import { XiaohongshuToMarkdownError } from './errors.ts'

const XHS_HOSTS = new Set([
  'xhslink.cn',
  'xhslink.com',
  'xhs.cn',
  'www.xiaohongshu.com',
  'xiaohongshu.com',
  'www.rednote.com',
  'rednote.com',
  'xhs.com',
  'www.xhs.com',
])

export function normalizeXiaohongshuUrl(raw: string): string {
  let value = extractUrlCandidate(decodeBasicHtmlEntities(String(raw ?? '').trim()))
  if (!value) return ''

  value = stripWrapper(stripWrapper(stripAngleWrapper(value), '"'), "'")
  value = value.replace(/\\+([:/&?=#%])/g, '$1')
  value = stripTrailingSharePunctuation(value)

  if (/^(?:xhslink\.cn|xhslink\.com|xhs\.cn|www\.xiaohongshu\.com|xiaohongshu\.com)\//i.test(value)) {
    value = `https://${value}`
  }

  try {
    const parsed = new URL(value)
    if (isXiaohongshuShortLinkHost(parsed.hostname) && parsed.protocol === 'http:') {
      parsed.protocol = 'https:'
    }
    return parsed.toString()
  } catch {
    return value
  }
}

export function assertXiaohongshuUrl(raw: string): string {
  const normalized = normalizeXiaohongshuUrl(raw)
  if (!isXiaohongshuUrl(normalized)) {
    throw new XiaohongshuToMarkdownError('INVALID_XIAOHONGSHU_URL', 'expected a Xiaohongshu URL', {
      url: raw,
    })
  }
  return normalized
}

export function isXiaohongshuUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && isAllowedHost(parsed.hostname)
  } catch {
    return false
  }
}

export function isXiaohongshuShortLinkUrl(value: string): boolean {
  try {
    return isXiaohongshuShortLinkHost(new URL(value).hostname)
  } catch {
    return false
  }
}

/** Desktop explore URL hydrates `audioInfo`; share `/discovery/item/` SSR often strips it.
 * Also rewrites note aliases the web app uses: `/search_result/<noteId>` and
 * `/user/profile/<uid>/<noteId>` → `/explore/<noteId>` (query kept). */
export function toXiaohongshuExploreUrl(value: string): string {
  try {
    const parsed = new URL(value)
    const noteId = extractXiaohongshuNoteId(parsed.pathname)
    if (noteId) {
      parsed.pathname = `/explore/${noteId}`
      return parsed.toString()
    }
    return parsed.toString()
  } catch {
    return value
  }
}

// Share links also open pages that are not one note: a user's profile, a
// board (专辑), a topic or a search. Those list many notes and have nothing to
// clip as a single note. Topics come as `/page/topics/<id>` and, from the app's
// share sheet, `/topic/normal/<id>?rn_deeplink=…`.
// Note: `/search_result/<noteId>` and `/user/profile/<uid>/<noteId>` embed a
// single note id — those are notes (see extractXiaohongshuNoteId), not lists.
const NON_NOTE_PAGES: readonly { kind: string; path: RegExp }[] = [
  { kind: 'user profile', path: /^\/user\/profile\// },
  { kind: 'board', path: /^\/board\// },
  { kind: 'topic', path: /^\/(?:page\/topics|topic)\// },
  { kind: 'search', path: /^\/search_result\b/ },
]

/** Kind of list page a Xiaohongshu URL opens, or null for notes and unknown pages. */
export function xiaohongshuNonNotePageKind(value: string): string | null {
  try {
    const parsed = new URL(value)
    if (!isAllowedHost(parsed.hostname) || isXiaohongshuShortLinkHost(parsed.hostname)) return null
    // Note-shaped aliases must not be classified as profile/search list pages.
    if (extractXiaohongshuNoteId(parsed.pathname)) return null
    return NON_NOTE_PAGES.find((page) => page.path.test(parsed.pathname))?.kind ?? null
  } catch {
    return null
  }
}

/** True for share/note detail URLs that carry (or can carry) an xsec_token. */
export function isXiaohongshuNoteUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    if (!isAllowedHost(parsed.hostname)) return false
    return extractXiaohongshuNoteId(parsed.pathname) !== null
  } catch {
    return false
  }
}

/** Note id from explore/discovery, or from web aliases search_result/<id> and profile/<uid>/<id>. */
function extractXiaohongshuNoteId(pathname: string): string | null {
  const explore = pathname.match(/\/(?:discovery\/item|explore)\/([a-zA-Z0-9]+)/i)
  if (explore?.[1]) return explore[1]
  const searchNote = pathname.match(/^\/search_result\/([a-zA-Z0-9]+)\/?$/i)
  if (searchNote?.[1]) return searchNote[1]
  const profileNote = pathname.match(/^\/user\/profile\/[a-zA-Z0-9]+\/([a-zA-Z0-9]+)\/?$/i)
  if (profileNote?.[1]) return profileNote[1]
  return null
}

/** Swap xhslink.com ↔ xhslink.cn while preserving path/query (same short id). */
export function alternateXiaohongshuShortLinkUrl(value: string): string | null {
  try {
    const parsed = new URL(value)
    const host = parsed.hostname.toLowerCase()
    if (host === 'xhslink.com' || host.endsWith('.xhslink.com')) {
      parsed.hostname = 'xhslink.cn'
      return parsed.toString()
    }
    if (host === 'xhslink.cn') {
      parsed.hostname = 'xhslink.com'
      return parsed.toString()
    }
    return null
  } catch {
    return null
  }
}

function extractUrlCandidate(value: string): string {
  const explicit = value.match(/https?:\/\/[^\s"'<>，。,;；、]+/i)?.[0]
  if (explicit) return explicit
  return (
    value.match(/(?:xhslink\.cn|xhslink\.com|xhs\.cn|www\.xiaohongshu\.com|xiaohongshu\.com)\/[^\s"'<>，。,;；、]+/i)?.[0] ??
    value
  )
}

function isAllowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return XHS_HOSTS.has(host) || host.endsWith('.xiaohongshu.com') || host.endsWith('.rednote.com')
}

function isXiaohongshuShortLinkHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'xhslink.cn' || host === 'xhslink.com' || host.endsWith('.xhslink.com') || host === 'xhs.cn'
}

function stripWrapper(value: string, wrapper: '"' | "'"): string {
  return value.startsWith(wrapper) && value.endsWith(wrapper) ? value.slice(1, -1).trim() : value
}

function stripAngleWrapper(value: string): string {
  return value.startsWith('<') && value.endsWith('>') ? value.slice(1, -1).trim() : value
}

function stripTrailingSharePunctuation(value: string): string {
  return value.replace(/[，。,;；!?！？、…]+$/u, '')
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
}
