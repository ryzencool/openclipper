// Weibo status URLs come in several shapes, all carrying a status id (numeric
// mid or base62 bid) as the last meaningful path segment:
//   https://weibo.com/1234567890/1234567890123456
//   https://weibo.com/1234567890/AbCdEfGhI
//   https://m.weibo.cn/detail/1234567890123456
//   https://m.weibo.cn/status/1234567890123456
//   https://weibo.com/detail/1234567890123456
const ID_SEGMENT_RE = /^[A-Za-z0-9]{9,}$/
// Headline articles use a long numeric object id, typically starting with 230940.
const ARTICLE_ID_RE = /^\d{10,}$/
// Segments that mark a profile/listing URL rather than a single status.
// `ttarticle` is an article, not a status; extractWeiboArticleId handles it.
const PROFILE_PREFIXES = new Set(['u', 'p', 'n', 'profile', 'users', 'at', 'ttarticle'])

// Weibo video pages identify the video object by a `<type>:<id>` fid, e.g.
//   https://video.weibo.com/show?fid=1034:1234567890123456
//   https://weibo.com/tv/show/1034:1234567890123456
// The fid is not a status id, so these cannot go through the status capture.
const VIDEO_FID_RE = /^\d{3,5}:\d{6,}$/

export function extractWeiboVideoFid(raw: string): string | null {
  const value = String(raw ?? '').trim()
  if (!value) return null
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  const host = parsed.hostname.toLowerCase()
  const path = parsed.pathname.replace(/\/+$/, '')
  if (host === 'video.weibo.com' && path.toLowerCase() === '/show') {
    const fid = parsed.searchParams.get('fid')?.trim() ?? ''
    return VIDEO_FID_RE.test(fid) ? fid : null
  }
  if (host === 'weibo.com' || host === 'www.weibo.com') {
    const fid = decodeURIComponent(path.match(/^\/tv\/show\/([^/]+)$/i)?.[1] ?? '')
    return VIDEO_FID_RE.test(fid) ? fid : null
  }
  return null
}

export function extractWeiboArticleId(raw: string): string | null {
  const value = String(raw ?? '').trim()
  if (!value) return null
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (!isWeiboHost(parsed.hostname)) return null
  if (!isWeiboArticlePath(parsed.pathname)) return null

  const fromQuery = parsed.searchParams.get('id')
  if (fromQuery && ARTICLE_ID_RE.test(fromQuery)) return fromQuery

  // Only the path form (/show/id/<id>); a hash share (/show#/id=…) is the
  // caller's to read.
  const showMatch = parsed.pathname.match(/\/(?:ttarticle\/x\/m\/show|article\/m\/show)\/id\/(\d{10,})/i)
  return showMatch?.[1] ?? null
}

export function extractWeiboId(raw: string): string | null {
  const value = String(raw ?? '').trim()
  if (!value) return null
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (!isWeiboHost(parsed.hostname)) return null

  const segments = parsed.pathname.split('/').filter(Boolean)
  if (segments.length === 0) return null

  // `/detail/<id>` or `/status/<id>` → the segment after the keyword.
  const keywordIndex = segments.findIndex((s) => s === 'detail' || s === 'status' || s === 'statuses')
  if (keywordIndex >= 0) {
    const candidate = segments[keywordIndex + 1]
    return candidate && ID_SEGMENT_RE.test(candidate) ? candidate : null
  }

  // `/<uid>/<id>` → the last segment is the status id. A single-segment path or a
  // profile prefix (`/u/<uid>`) is a profile, not a status.
  if (segments.length < 2 || PROFILE_PREFIXES.has(segments[0]?.toLowerCase() ?? '')) return null
  const last = segments[segments.length - 1]
  return last && ID_SEGMENT_RE.test(last) ? last : null
}

function isWeiboArticlePath(pathname: string): boolean {
  const path = pathname.toLowerCase()
  return (
    path.includes('/ttarticle') ||
    path.includes('/article/m/show') ||
    path === '/article' ||
    path.startsWith('/article/')
  )
}

function isWeiboHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return (
    host === 'weibo.com' ||
    host === 'weibo.cn' ||
    host.endsWith('.weibo.com') ||
    host.endsWith('.weibo.cn')
  )
}
