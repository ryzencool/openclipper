const BILIBILI_HOST_RE = /(^|\.)bilibili\.com$/i
const B23_HOST_RE = /(^|\.)b23\.tv$/i
// Share / i18n pages insert a locale segment before /video|/opus|/read|/dynamic
// (e.g. /zh-Hans/video/BVxxx). Strip it so matching and canonical URLs stay stable.
const LOCALE_PATH_RE = /^\/(?:zh(?:-Hans|-CN|-TW|-HK)?|en(?:-US)?|ja(?:-JP)?)(?=\/)/i
const VIDEO_PATH_RE = /^\/video\/(?:BV[0-9A-Za-z]+|av\d+)/i
// 图文 / 动态 / 专栏 (non-video content).
const OPUS_PATH_RE = /^\/opus\/(\d+)\/?$/
const MOBILE_DYNAMIC_PATH_RE = /^\/dynamic\/(\d+)\/?$/
const T_HOST_RE = /^t\.bilibili\.com$/i
const T_PATH_RE = /^\/(\d+)\/?$/
const READ_PATH_RE = /^\/read\/(?:cv|mobile\/)(\d+)\/?$/i

export type BilibiliPostRef = { id: string; kind: 'article' } | { id: string; kind: 'dynamic' }

/** Drop a leading /zh-Hans (etc.) segment from a bilibili.com pathname. */
function stripBilibiliLocalePath(pathname: string): string {
  return pathname.replace(LOCALE_PATH_RE, '')
}

/** Opus / dynamic / column reference for a bilibili.com URL, or null (videos, b23 links, anything else). */
export function parseBilibiliPostRef(value: string): BilibiliPostRef | null {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    return null
  }
  if (!/^https?:$/.test(parsed.protocol) || !BILIBILI_HOST_RE.test(parsed.hostname)) return null
  const path = stripBilibiliLocalePath(parsed.pathname)
  if (T_HOST_RE.test(parsed.hostname)) {
    const id = T_PATH_RE.exec(path)?.[1]
    return id ? { id, kind: 'dynamic' } : null
  }
  const opus = OPUS_PATH_RE.exec(path)?.[1] ?? (/^m\./i.test(parsed.hostname) ? MOBILE_DYNAMIC_PATH_RE.exec(path)?.[1] : undefined)
  if (opus) return { id: opus, kind: 'dynamic' }
  const article = READ_PATH_RE.exec(path)?.[1]
  return article ? { id: article, kind: 'article' } : null
}

export function normalizeBilibiliUrl(raw: string): string {
  let value = String(raw ?? '').trim()
  if (!value) return ''

  value = stripWrapper(value, '"')
  value = stripWrapper(value, "'")
  value = stripAngleWrapper(value)
  value = value.replace(/\\+([:/&?=#%])/g, '$1')
  value = decodeBasicHtmlEntities(value)

  if (/^(?:www\.|m\.)?bilibili\.com\//i.test(value) || /^b23\.tv\//i.test(value) || value.startsWith('//')) {
    value = `https://${value.replace(/^\/+/, '')}`
  }

  try {
    const parsed = new URL(value)
    parsed.protocol = 'https:'
    parsed.hash = ''
    if (B23_HOST_RE.test(parsed.hostname)) {
      // Short link: keep the path, drop the tracking query.
      parsed.search = ''
      return parsed.toString()
    }
    if (BILIBILI_HOST_RE.test(parsed.hostname)) {
      // Keep only the episode selector `p`; strip locale + the rest of the query.
      const p = parsed.searchParams.get('p')
      const pathname = stripBilibiliLocalePath(parsed.pathname)
      const base = `${parsed.origin}${pathname}`
      return p ? `${base}?p=${p}` : base
    }
    return value
  } catch {
    return value
  }
}

export function isBilibiliUrl(value: string): boolean {
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:') return false
    if (B23_HOST_RE.test(parsed.hostname)) return parsed.pathname.replace(/\/+$/, '').length > 1
    if (!BILIBILI_HOST_RE.test(parsed.hostname)) return false
    const path = stripBilibiliLocalePath(parsed.pathname)
    return VIDEO_PATH_RE.test(path) || parseBilibiliPostRef(value) !== null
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
