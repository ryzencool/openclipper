// Mastodon (and servers speaking its API: Pleroma, Akkoma, GoToSocial…) from
// the instance's own API, no web view: a status at `/@user/<id>` (or
// `/users/<user>/statuses/<id>`) is asked for at `/api/v1/statuses/<id>`.
// The note holds the status, its content warning, pictures and video, a link
// card, and the author's own replies that continue it. Anyone can run an
// instance and a link doesn't say what runs behind it, so `site.json` names the
// known ones; add yours there.
import { image, settle, shortTitle, summary } from '../../lib/body.ts'
import type { Site, SiteContext, SiteNote } from '../../lib/site.ts'

type Account = { id: string; acct: string; username: string; display_name?: string; url?: string }
type Attachment = { type: string; url?: string; preview_url?: string; remote_url?: string; description?: string | null }
type Status = {
  id: string
  url?: string
  uri?: string
  created_at?: string
  content?: string
  spoiler_text?: string
  in_reply_to_id?: string | null
  account: Account
  media_attachments?: Attachment[]
  card?: { url?: string; title?: string; description?: string } | null
  reblog?: Status | null
  tags?: { name: string }[]
  poll?: { options?: { title: string; votes_count?: number | null }[] } | null
}

const PATHS = [/^\/@[^/]+\/(\d+)\/?$/, /^\/users\/[^/]+\/statuses\/(\d+)\/?$/, /^\/notice\/([A-Za-z0-9]+)\/?$/]

function route(url: string): { origin: string; id: string } | null {
  try {
    const u = new URL(url)
    for (const p of PATHS) {
      const m = p.exec(u.pathname)
      if (m) return { origin: u.origin, id: m[1] }
    }
  } catch {}
  return null
}

/** Mastodon's status HTML (p, br, a, lists, quotes, code) as Markdown. */
export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><head></head><body>${html}</body></html>`, 'text/html')
  const walk = (node: Node): string => {
    if (node.nodeType === 3) return (node.textContent ?? '').replace(/\s+/g, ' ')
    if (node.nodeType !== 1) return ''
    const el = node as Element
    const tag = el.tagName.toLowerCase()
    const cls = el.getAttribute('class') ?? ''
    if (/\binvisible\b/.test(cls)) return ''
    const inner = () => Array.from(el.childNodes).map(walk).join('')
    switch (tag) {
      case 'br':
        return '\n'
      case 'p':
      case 'div':
        return `\n\n${inner().trim()}\n\n`
      case 'a': {
        const href = el.getAttribute('href') ?? ''
        const text = inner().trim()
        if (!href) return text
        // A link that shows its own address, partly hidden: the whole address.
        if (el.querySelector('.invisible, .ellipsis')) {
          return `[${href.replace(/^https?:\/\//, '')}](${href})`
        }
        return `[${text}](${href})`
      }
      case 'strong':
      case 'b':
        return `**${inner()}**`
      case 'em':
      case 'i':
        return `*${inner()}*`
      case 'del':
      case 's':
        return `~~${inner()}~~`
      case 'code':
        return el.parentElement?.tagName.toLowerCase() === 'pre' ? inner() : `\`${inner()}\``
      case 'pre':
        return `\n\n\`\`\`\n${el.textContent ?? ''}\n\`\`\`\n\n`
      case 'blockquote':
        return `\n\n${inner()
          .trim()
          .split('\n')
          .map((l) => `> ${l}`)
          .join('\n')}\n\n`
      case 'li': {
        const ordered = el.parentElement?.tagName.toLowerCase() === 'ol'
        const index = Array.from(el.parentElement?.children ?? []).indexOf(el) + 1
        return `\n${ordered ? `${index}.` : '-'} ${inner().trim()}`
      }
      case 'ul':
      case 'ol':
        return `\n${inner()}\n\n`
      case 'img':
        return el.getAttribute('alt') ?? ''
      default:
        return inner()
    }
  }
  return walk(doc.body)
    .split('\n')
    .map((l) => l.replace(/[ \t]+$/g, '').replace(/^ /, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function media(list: Attachment[] = []): string {
  return list
    .map((a) => {
      const alt = (a.description ?? '').replace(/[\[\]\n]/g, ' ').trim()
      if (a.type === 'image') return image(a.url ?? a.remote_url ?? '', alt)
      if (a.type === 'video' || a.type === 'gifv' || a.type === 'audio') {
        return [image(a.preview_url ?? ''), a.url ? `[▶ ${a.type === 'audio' ? 'Audio' : 'Video'}](${a.url})` : ''].filter(Boolean).join('\n\n')
      }
      return a.url ? `[${a.url}](${a.url})` : ''
    })
    .filter(Boolean)
    .join('\n\n')
}

function statusMarkdown(s: Status): string {
  const parts: string[] = []
  if (s.spoiler_text) parts.push(`> **CW:** ${s.spoiler_text}`)
  parts.push(htmlToMarkdown(s.content ?? ''))
  if (s.poll?.options?.length) parts.push(s.poll.options.map((o) => `- ${o.title}${o.votes_count != null ? ` (${o.votes_count})` : ''}`).join('\n'))
  parts.push(media(s.media_attachments))
  if (s.card?.url && !s.media_attachments?.length) {
    parts.push([`> **[${s.card.title || s.card.url}](${s.card.url})**`, s.card.description ? `> ${s.card.description}` : ''].filter(Boolean).join('\n'))
  }
  return parts.filter(Boolean).join('\n\n')
}

async function json<T>(ctx: SiteContext, url: string): Promise<T | null> {
  try {
    const response = await ctx.fetch(url, { headers: { Accept: 'application/json' } })
    if (!response.ok || !/json/.test(response.headers.get('content-type') ?? '')) return null
    return (await response.json()) as T
  } catch {
    return null
  }
}

export default {
  matches: (url) => route(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const r = route(ctx.url)
    if (!r) return null
    let status = await json<Status>(ctx, `${r.origin}/api/v1/statuses/${r.id}`)
    if (!status?.id || !status.account) return null
    if (status.reblog) status = status.reblog
    const chain: Status[] = [status]
    const context = await json<{ descendants?: Status[] }>(ctx, `${r.origin}/api/v1/statuses/${status.id}/context`)
    let last = status
    for (const d of context?.descendants ?? []) {
      if (d.in_reply_to_id === last.id && d.account.id === status.account.id) {
        chain.push(d)
        last = d
      }
    }
    const markdown = settle(chain.map(statusMarkdown).filter(Boolean).join('\n\n---\n\n'))
    const text = htmlToMarkdown(status.content ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    const acct = status.account.acct.includes('@') ? status.account.acct : `${status.account.acct}@${new URL(r.origin).host}`
    return {
      title: shortTitle(status.spoiler_text || (text.split('\n')[0] ?? '').replace(/https?:\/\/\S+/g, '').trim()) || `Post by @${acct}`,
      author: status.account.display_name || `@${acct}`,
      published: status.created_at ?? '',
      description: summary(text),
      site: 'Mastodon',
      url: status.url || ctx.url,
      tags: (status.tags ?? []).map((t) => t.name),
      markdown,
    }
  },
} satisfies Site
