const WECHAT_ARTICLE_HOST = 'mp.weixin.qq.com'

// In-app SPA viewer routes (e.g. t=pages/image_detail from a masonry tap) share the
// same appmsg identity (__biz/mid/idx/sn) as the underlying article or image-share
// post. Strip the viewer route so capture opens the real content page that the
// existing article / image_share parsers already handle.
const WECHAT_IMAGE_DETAIL_ROUTE = 'pages/image_detail'
const WECHAT_APPMSG_IDENTITY_KEYS = ['__biz', 'mid', 'idx', 'sn', 'chksm'] as const

export function normalizeWechatArticleUrl(raw: string): string {
  let value = String(raw ?? '').trim()
  if (!value) return ''

  value = stripWrapper(value, '"')
  value = stripWrapper(value, "'")
  value = stripAngleWrapper(value)
  value = value.replace(/\\+([:/&?=#%])/g, '$1')
  value = decodeBasicHtmlEntities(value)

  if (value.startsWith(`${WECHAT_ARTICLE_HOST}/`) || value.startsWith(`//${WECHAT_ARTICLE_HOST}/`)) {
    value = `https://${value.replace(/^\/+/, '')}`
  }

  try {
    const parsed = new URL(value)
    if (parsed.hostname.toLowerCase() !== WECHAT_ARTICLE_HOST) return value
    parsed.protocol = 'https:'
    parsed.hostname = WECHAT_ARTICLE_HOST
    rewriteWechatImageDetailRoute(parsed)
    return parsed.toString()
  } catch {
    return value
  }
}

function isWechatQrCodeUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    return (
      parsed.protocol === 'https:'
      && parsed.hostname.toLowerCase() === WECHAT_ARTICLE_HOST
      && /^\/cgi-bin\/showqrcode\/?$/i.test(parsed.pathname)
    )
  } catch {
    return false
  }
}

export function isWechatArticleUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== WECHAT_ARTICLE_HOST) return false
    // QR-code ticket pages are not articles.
    return !isWechatQrCodeUrl(value)
  } catch {
    return false
  }
}

function rewriteWechatImageDetailRoute(parsed: URL): void {
  if (parsed.searchParams.get('t') !== WECHAT_IMAGE_DETAIL_ROUTE) return
  if (!parsed.searchParams.get('__biz') || !parsed.searchParams.get('mid') || !parsed.searchParams.get('sn')) {
    return
  }

  const next = new URLSearchParams()
  for (const key of WECHAT_APPMSG_IDENTITY_KEYS) {
    const value = parsed.searchParams.get(key)
    if (value) next.set(key, value)
  }
  const scene = parsed.searchParams.get('scene')
  if (scene) next.set('scene', scene)

  parsed.search = next.toString() ? `?${next.toString()}` : ''
  parsed.hash = ''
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
