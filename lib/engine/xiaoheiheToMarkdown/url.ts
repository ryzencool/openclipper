// Share links come in a few shapes, all carrying the same short link id:
//   https://api.xiaoheihe.cn/v3/bbs/app/api/web/share?...&link_id=0123456789ab
//   https://www.xiaoheihe.cn/app/bbs/link/0123456789ab?...
//   https://xiaoheihe.cn/bbs/link/0123456789ab
const LINK_PATH_RE = /(?:^|\/)(?:app\/)?bbs\/link\/([a-z0-9]+)/i

function extractXiaoheiheLinkId(raw: string): string | null {
  const value = String(raw ?? '').trim()
  if (!value) return null
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (!isXiaoheiheHost(parsed.hostname)) return null

  const fromQuery = parsed.searchParams.get('link_id')
  if (fromQuery && /^[a-z0-9]+$/i.test(fromQuery)) return fromQuery

  const fromPath = parsed.pathname.match(LINK_PATH_RE)?.[1]
  if (fromPath) return fromPath

  return null
}

export function normalizeXiaoheiheUrl(raw: string): string {
  const value = String(raw ?? '').trim()
  const linkId = extractXiaoheiheLinkId(value)
  // Canonical, shareable web target that renders the post (and self-signs the API call).
  if (linkId) return `https://www.xiaoheihe.cn/app/bbs/link/${linkId}`
  return value
}

export function isXiaoheiheUrl(value: string): boolean {
  return extractXiaoheiheLinkId(value) !== null
}

function isXiaoheiheHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'xiaoheihe.cn' || host.endsWith('.xiaoheihe.cn')
}
