const ZHIHU_HOST_RE = /(^|\.)zhihu\.com$/i
const PIN_PATH_RE = /^\/pin\/(\d+)/
// App/search share pages (`/tardis/zm/art/<id>`, `/tardis/bd/ans/<id>`) render the
// same article/answer under a different path; map them to the canonical page.
const TARDIS_ARTICLE_RE = /^\/tardis\/[a-z]+\/art\/(\d+)/i
const TARDIS_ANSWER_RE = /^\/tardis\/[a-z]+\/ans\/(\d+)/i

function normalizeZhihuUrl(raw: string): string {
  let value = String(raw ?? '').trim()
  if (!value) return ''

  value = stripWrapper(value, '"')
  value = stripWrapper(value, "'")
  value = stripAngleWrapper(value)
  value = value.replace(/\\+([:/&?=#%])/g, '$1')
  value = decodeBasicHtmlEntities(value)

  if (/^(?:www\.|zhuanlan\.)?zhihu\.com\//i.test(value) || value.startsWith('//')) {
    value = `https://${value.replace(/^\/+/, '')}`
  }

  try {
    const parsed = new URL(value)
    if (!ZHIHU_HOST_RE.test(parsed.hostname)) return value
    parsed.protocol = 'https:'
    parsed.hash = ''
    if (/^m\.zhihu\.com$/i.test(parsed.hostname)) parsed.hostname = 'www.zhihu.com'
    const tardisArticleId = parsed.pathname.match(TARDIS_ARTICLE_RE)?.[1]
    if (tardisArticleId) return `https://zhuanlan.zhihu.com/p/${tardisArticleId}`
    const tardisAnswerId = parsed.pathname.match(TARDIS_ANSWER_RE)?.[1]
    if (tardisAnswerId) return `https://www.zhihu.com/answer/${tardisAnswerId}`
    const pinId = parsed.pathname.match(PIN_PATH_RE)?.[1]
    if (pinId) {
      parsed.hostname = 'www.zhihu.com'
      parsed.pathname = `/pin/${pinId}`
      parsed.search = ''
    }
    return parsed.toString()
  } catch {
    return value
  }
}

export function extractZhihuPinId(raw: string): string | null {
  try {
    const parsed = new URL(normalizeZhihuUrl(raw) || raw)
    if (!ZHIHU_HOST_RE.test(parsed.hostname)) return null
    return parsed.pathname.match(PIN_PATH_RE)?.[1] ?? null
  } catch {
    return null
  }
}

function stripWrapper(value: string, wrapper: '"' | "'"): string {
  return value.startsWith(wrapper) && value.endsWith(wrapper) ? value.slice(1, -1).trim() : value
}

function stripAngleWrapper(value: string): string {
  return value.startsWith('<') && value.endsWith('>') ? value.slice(1, -1).trim() : value
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(Number.parseInt(code, 16)))
}
