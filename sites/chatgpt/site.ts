// ChatGPT shared conversations (chatgpt.com/share/<id>) from the share's own
// JSON (`/backend-api/share/<id>`), no web view: each question and the answer
// as ChatGPT wrote it in Markdown, without its hidden steps (reasoning, tool
// calls, searches) or citation marks.
import { settle, shortTitle, summary } from '../../lib/body.ts'
import type { Site, SiteNote } from '../../lib/site.ts'

type Message = {
  author?: { role?: string }
  recipient?: string
  channel?: string
  create_time?: number | null
  content?: { content_type?: string; parts?: unknown[]; text?: string }
  metadata?: { is_visually_hidden_from_conversation?: boolean; is_thinking_preamble_message?: boolean }
}
type Share = {
  title?: string
  create_time?: number
  update_time?: number
  linear_conversation?: { message?: Message }[]
  mapping?: Record<string, { message?: Message; parent?: string | null }>
  current_node?: string
}

function shareId(url: string): string | null {
  try {
    const u = new URL(url)
    if (!/(^|\.)chatgpt\.com$|(^|\.)chat\.openai\.com$/i.test(u.hostname)) return null
    return /^\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?share\/([0-9a-f-]{20,})/i.exec(u.pathname)?.[1] ?? null
  } catch {
    return null
  }
}

/** ChatGPT's inline marks: entities keep their name, citations and others go. */
function clean(text: string): string {
  return text
    .replace(/<Entity\b[^>]*\bvalue="([^"]*)"[^>]*\/>/g, '$1')
    .replace(/<Cite\b[^>]*\/>/g, '')
    .replace(/<\/?badge\b[^>]*>/g, '')
    .replace(/\uE200entity\uE202(\[[^\uE201]*\])\uE201/g, (_, json: string) => {
      try {
        const parts = JSON.parse(json) as string[]
        return parts[1] ?? ''
      } catch {
        return ''
      }
    })
    .replace(/\uE200[^\uE201]*\uE201/g, '')
    .replace(/[\uE200-\uE2FF]/g, '')
    .replace(/[ \t]+([.,;:!?。，；：！？])/g, '$1')
}

/** ChatGPT's \\[…\\] and \\(…\\) maths as $$…$$ and $…$, outside code. */
function math(text: string): string {
  return text
    .split(/(```[\s\S]*?```|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2
        ? part
        : part.replace(/\\\[([\s\S]+?)\\\]/g, (_, m: string) => `$$${m.trim()}$$`).replace(/\\\((.+?)\\\)/g, (_, m: string) => `$${m.trim()}$`),
    )
    .join('')
}

function textOf(message: Message): string {
  const content = message.content ?? {}
  if (content.content_type !== 'text' && content.content_type !== 'multimodal_text') return ''
  return (content.parts ?? [])
    .map((p) => (typeof p === 'string' ? p : ''))
    .join('\n\n')
    .trim()
}

/** The conversation's messages in order: the linear copy, else the branch to the current node. */
function messages(share: Share): Message[] {
  if (share.linear_conversation?.length) return share.linear_conversation.map((n) => n.message).filter((m): m is Message => !!m)
  const out: Message[] = []
  let id = share.current_node
  while (id && share.mapping?.[id]) {
    const node = share.mapping[id]
    if (node.message) out.unshift(node.message)
    id = node.parent ?? undefined
  }
  return out
}

export default {
  matches: (url) => shareId(url) !== null,
  async read(ctx): Promise<SiteNote | null> {
    const id = shareId(ctx.url)
    if (!id) return null
    const response = await ctx.fetch(`https://chatgpt.com/backend-api/share/${id}`, { headers: { Accept: 'application/json' } })
    if (!response.ok) return null
    const share = (await response.json()) as Share
    const turns: { role: 'user' | 'assistant'; text: string }[] = []
    for (const m of messages(share)) {
      const role = m.author?.role
      if (role !== 'user' && role !== 'assistant') continue
      if (m.metadata?.is_visually_hidden_from_conversation) continue
      // What it said while thinking ("I'll focus on…") is folded away in ChatGPT too.
      if (role === 'assistant' && (m.channel === 'commentary' || m.metadata?.is_thinking_preamble_message)) continue
      if (role === 'assistant' && m.recipient && m.recipient !== 'all') continue
      const text = math(clean(textOf(m)))
      if (!text) continue
      const last = turns[turns.length - 1]
      if (last && last.role === role) last.text += `\n\n${text}`
      else turns.push({ role, text })
    }
    if (!turns.length) return null
    const zh = /^zh/i.test(ctx.language)
    const markdown = settle(
      turns
        .map((t) =>
          t.role === 'user'
            ? `> **${zh ? '提问' : 'You'}**\n>\n${t.text
                .split('\n')
                .map((l) => (l ? `> ${l}` : '>'))
                .join('\n')}`
            : t.text,
        )
        .join('\n\n---\n\n'),
    )
    const question = turns.find((t) => t.role === 'user')?.text ?? ''
    const title = share.title && !/^(New chat|新聊天|新对话)$/i.test(share.title) ? share.title : shortTitle(question)
    const answer = turns.find((t) => t.role === 'assistant')?.text ?? question
    return {
      title: title || 'ChatGPT',
      author: 'ChatGPT',
      published: share.create_time ? new Date(share.create_time * 1000).toISOString() : '',
      description: summary(answer),
      site: 'ChatGPT',
      url: `https://chatgpt.com/share/${id}`,
      markdown,
    }
  },
} satisfies Site
