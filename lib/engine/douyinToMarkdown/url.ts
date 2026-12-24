const DOUYIN_HOST_RE = /(^|\.)douyin\.com$/i
const IESDOUYIN_HOST_RE = /(^|\.)iesdouyin\.com$/i
const SHORT_HOST_RE = /^v\.douyin\.com$/i
// Videos live under /video/<id>; image posts (图文 / 图集) under /note/<id> or /slides/<id>.
const VIDEO_PATH_RE = /^\/(?:video|note|slides)\/\d+/
const SHARE_PATH_RE = /^\/share\/(?:video|note|slides)\/\d+/

export function normalizeDouyinUrl(raw: string): string {
  let value = String(raw ?? '').trim()
  if (!value) return ''

  value = stripWrapper(value, '"')
  value = stripWrapper(value, "'")
  value = stripAngleWrapper(value)
  value = value.replace(/\\+([:/&?=#%])/g, '$1')
  value = decodeBasicHtmlEntities(value)

  if (/^(?:www\.|v\.|m\.)?douyin\.com\//i.test(value) || /^(?:www\.)?iesdouyin\.com\//i.test(value) || value.startsWith('//')) {
    value = `https://${value.replace(/^\/+/, '')}`
  }

  try {
    const parsed = new URL(value)
    parsed.protocol = 'https:'
    parsed.hash = ''
    if (SHORT_HOST_RE.test(parsed.hostname)) {
      parsed.search = ''
      return parsed.toString()
    }
    if (DOUYIN_HOST_RE.test(parsed.hostname)) {
      // A specific video shared from a user feed comes as ?modal_id=<id>.
      const modalId = parsed.searchParams.get('modal_id')
      if (!VIDEO_PATH_RE.test(parsed.pathname) && modalId && /^\d+$/.test(modalId)) {
        return `https://www.douyin.com/video/${modalId}`
      }
      return `${parsed.origin}${parsed.pathname}`
    }
    if (IESDOUYIN_HOST_RE.test(parsed.hostname)) {
      return `${parsed.origin}${parsed.pathname}`
    }
    return value
  } catch {
    return value
  }
}

export function isDouyinUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:') return false
    if (SHORT_HOST_RE.test(parsed.hostname)) return parsed.pathname.replace(/\/+$/, '').length > 1
    if (IESDOUYIN_HOST_RE.test(parsed.hostname)) return SHARE_PATH_RE.test(parsed.pathname)
    return DOUYIN_HOST_RE.test(parsed.hostname) && VIDEO_PATH_RE.test(parsed.pathname)
  } catch {
    return false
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
