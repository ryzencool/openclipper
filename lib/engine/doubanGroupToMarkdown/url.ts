const HOST_RE = /^(?:www\.|m\.)?douban\.com$/i

function toUrl(rawUrl: string): URL | null {
  const value = String(rawUrl ?? '')
    .trim()
    .replace(/^["'<]+|["'>]+$/g, '')
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

/** Path on douban.com, unwrapping /doubanapp/dispatch?uri=<path> and /doubanapp/dispatch/<path>. */
function doubanPath(rawUrl: string): string | null {
  const url = toUrl(rawUrl)
  if (!url || !HOST_RE.test(url.hostname)) return null
  let path = url.pathname.replace(/\/{2,}/g, '/')
  if (/^\/doubanapp\/dispatch\/?$/i.test(path)) {
    const uri = url.searchParams.get('uri') ?? ''
    path = (uri.split(/[?#]/)[0] ?? '').replace(/^(?!\/)/, '/')
  } else {
    const nested = /^\/doubanapp\/dispatch\/(.+)$/i.exec(path)
    if (nested && nested[1]) path = ('/' + nested[1]).replace(/\/{2,}/g, '/')
  }
  return path
}

/** App-share wrappers become the underlying www.douban.com path (notes, reviews, topics, ...). */
export function normalizeDoubanDispatchUrl(rawUrl: string): string {
  const original = String(rawUrl ?? '').trim()
  const url = toUrl(original)
  if (!url || !HOST_RE.test(url.hostname)) return original
  const originalPath = url.pathname.replace(/\/{2,}/g, '/')
  if (!/^\/doubanapp\/dispatch/i.test(originalPath)) return original
  const path = doubanPath(original)
  if (!path || path === '/' || /^\/doubanapp\/dispatch/i.test(path)) return original
  const canonicalPath = path.endsWith('/') ? path : path + '/'
  return 'https://www.douban.com' + canonicalPath
}
