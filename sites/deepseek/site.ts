// DeepSeek shared conversations (chat.deepseek.com/share/<id>) from the
// share's JSON (`/api/v0/share/content`), no web view: each question, the
// model's thinking (as a quote) and its answer in Markdown.
import { settle, shortTitle, summary } from '../../lib/body.ts'
import type { Site, SiteNote } from '../../lib/site.ts'

const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'

type Fragment = { type?: string; content?: string; elapsed_secs?: number }
type Message = { role?: string; inserted_at?: number; fragments?: Fragment[]; content?: string; thinking_content?: string }
type Share = { title?: string; messages?: Message[] }

function shareId(url: string): string | null {
  try {
    const u = new URL(url)
    if (!/^chat\.deepseek\.com$/i.test(u.hostname)) return null
    return /^\/share\/([A-Za-z0-9_-]+)/.exec(u.pathname)?.[1] ?? null
  } catch {
    return null
  }
}

function quote(text: string): string {
  return text
    .split('\n')
    .map((l) => (l ? `> ${l}` : '>'))
    .join('\n')
}

/** Citation marks ([citation:3]) point at search results the note doesn't keep. */
function clean(text: string): string {
  return text.replace(/\s*\[citation:\d+\]/g, '').trim()
}

export default {
  matches: (url) => shareId(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const id = shareId(ctx.url)
    if (!id) return null
    const response = await ctx.fetch(`https://chat.deepseek.com/api/v0/share/content?share_id=${encodeURIComponent(id)}`, {
      headers: { Accept: 'application/json', 'User-Agent': UA, Referer: ctx.url },
    })
    if (!response.ok) return null
    const body = (await response.json()) as { code?: number; data?: { biz_code?: number; biz_data?: Share } }
    const share = body.data?.biz_data
    if (!share?.messages?.length) return null
    const zh = /^zh/i.test(ctx.language)
    const blocks: string[] = []
    let question = ''
    let answer = ''
    for (const m of share.messages) {
      const fragments = m.fragments?.length
        ? m.fragments
        : [
            ...(m.thinking_content ? [{ type: 'THINK', content: m.thinking_content }] : []),
            { type: m.role === 'USER' ? 'REQUEST' : 'RESPONSE', content: m.content ?? '' },
          ]
      if (m.role === 'USER') {
        const text = fragments.map((f) => f.content ?? '').join('\n\n').trim()
        if (!text) continue
        question ||= text
        blocks.push(quote(`**${zh ? '提问' : 'You'}**\n\n${text}`))
        continue
      }
      const parts: string[] = []
      for (const f of fragments) {
        const text = clean(f.content ?? '')
        if (!text) continue
        if (f.type === 'THINK') {
          const label = zh ? `思考${f.elapsed_secs ? `（${Math.round(f.elapsed_secs)} 秒）` : ''}` : `Thinking${f.elapsed_secs ? ` (${Math.round(f.elapsed_secs)}s)` : ''}`
          parts.push(quote(`**${label}**\n\n${text}`))
        } else if (f.type === 'RESPONSE' || !f.type) {
          answer ||= text
          parts.push(text)
        }
      }
      if (parts.length) blocks.push(parts.join('\n\n'))
    }
    if (!blocks.length) return null
    const title = share.title && !/^(Shared Conversation|分享的对话|新对话)$/i.test(share.title) ? share.title : shortTitle(question)
    const first = share.messages[0]?.inserted_at
    return {
      title: title || 'DeepSeek',
      author: 'DeepSeek',
      published: first ? new Date(first * 1000).toISOString() : '',
      description: summary(answer || question),
      site: 'DeepSeek',
      url: `https://chat.deepseek.com/share/${id}`,
      markdown: settle(blocks.join('\n\n---\n\n')),
    }
  },
} satisfies Site
