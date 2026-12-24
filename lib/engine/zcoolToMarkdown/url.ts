import type { ZcoolLink } from './types.ts'

const HOST_RE = /^(?:www\.|m\.)?zcool\.com\.cn$/i
/** Base64url-ish content ids used by ZCOOL, e.g. ZNzA2MDcxNzY= / ZMTgwODM2NA== */
const CONTENT_ID_RE = /^Z[A-Za-z0-9_-]+=*$/
const KIND_RE = /^(?:article|work)$/i

export function parseZcoolLink(rawUrl: string): ZcoolLink | null {
  const value = String(rawUrl ?? '')
    .trim()
    .replace(/^["'<]+|["'>]+$/g, '')
  if (!value) return null

  let parsed: URL
  try {
    parsed = new URL(value.startsWith('//') ? `https:${value}` : value)
  } catch {
    return null
  }

  if (!(parsed.protocol === 'http:' || parsed.protocol === 'https:')) return null
  if (!HOST_RE.test(parsed.hostname.toLowerCase())) return null

  const segments = parsed.pathname.split('/').filter(Boolean)
  const kindRaw = segments[0]?.toLowerCase() ?? ''
  if (!KIND_RE.test(kindRaw) || !segments[1]) return null

  const kind = kindRaw === 'article' ? 'article' : 'work'
  const rawId = segments[1].replace(/\.html?$/i, '')
  if (!CONTENT_ID_RE.test(rawId)) return null

  return {
    canonicalUrl: `https://www.zcool.com.cn/${kind}/${rawId}.html`,
    id: rawId,
    kind,
  }
}
