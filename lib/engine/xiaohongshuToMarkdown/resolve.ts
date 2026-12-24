import type { FetchLike } from '../net/fetchWithTimeout.ts'
import {
  alternateXiaohongshuShortLinkUrl,
  assertXiaohongshuUrl,
  isXiaohongshuNoteUrl,
  isXiaohongshuShortLinkUrl,
  normalizeXiaohongshuUrl,
} from './url.ts'

const DEFAULT_RESOLVE_TIMEOUT_MS = 12_000
const MAX_REDIRECT_HOPS = 8

const RESOLVE_HEADERS: Record<string, string> = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  'Cache-Control': 'no-cache',
  Pragma: 'no-cache',
  Referer: 'https://www.xiaohongshu.com/',
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
}

type ResolveXiaohongshuUrlOptions = {
  fetcher: FetchLike
  timeoutMs?: number
}

type XiaohongshuResolveCookie = {
  domain: string
  name: string
  path: string
  value: string
}

type ResolvedXiaohongshuUrl = {
  /** Cookies collected while following short-link redirects (for the note's own request). */
  cookies: XiaohongshuResolveCookie[]
  /** Original short-link URL when resolved from one. */
  fromShortLink?: string
  /** True when a short link was expanded to a note URL. */
  resolved: boolean
  /** URL that should be opened for content capture. */
  url: string
}

type RedirectResolveResult = {
  cookies: XiaohongshuResolveCookie[]
  url: string | null
}

/**
 * Expand Xiaohongshu short links to a note URL when redirects expose one.
 * Falls back to the normalized input when HTTP resolution cannot recover a note
 * URL. Cookies from the redirect chain are returned so the note is asked for in
 * the same session.
 */
export async function resolveXiaohongshuCaptureUrl(
  rawUrl: string,
  options: ResolveXiaohongshuUrlOptions,
): Promise<ResolvedXiaohongshuUrl> {
  const url = assertXiaohongshuUrl(rawUrl)
  if (!isXiaohongshuShortLinkUrl(url)) {
    return { cookies: [], resolved: false, url }
  }

  const candidates = uniqueUrls([url, alternateXiaohongshuShortLinkUrl(url)])
  for (const candidate of candidates) {
    const resolved = await resolveXiaohongshuShortLinkHttpDetailed(candidate, options)
    if (resolved.url) {
      return {
        cookies: resolved.cookies,
        fromShortLink: url,
        resolved: true,
        url: resolved.url,
      }
    }
  }

  return { cookies: [], fromShortLink: url, resolved: false, url }
}

type FetchXiaohongshuPageHtmlOptions = ResolveXiaohongshuUrlOptions & {
  cookies?: XiaohongshuResolveCookie[]
}

/** A note page's source, whose server-drawn `__INITIAL_STATE__` holds the note. */
export async function fetchXiaohongshuPageHtml(
  rawUrl: string,
  options: FetchXiaohongshuPageHtmlOptions,
): Promise<{ finalUrl: string; html: string } | null> {
  const url = assertXiaohongshuUrl(rawUrl)
  if (!isXiaohongshuNoteUrl(url)) return null

  const fetcher = options.fetcher
  const timeoutMs = options.timeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetcher(url, {
      headers: {
        ...RESOLVE_HEADERS,
        ...(options.cookies && options.cookies.length > 0
          ? { Cookie: formatCookieHeader(options.cookies) }
          : {}),
      },
      redirect: 'follow',
      signal: controller.signal,
    })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return null
    }
    const html = await response.text()
    if (!html.trim()) return null
    const finalUrl = normalizeResponseUrl(response.url, url) ?? url
    return { finalUrl, html }
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function resolveXiaohongshuShortLinkHttpDetailed(
  rawUrl: string,
  options: ResolveXiaohongshuUrlOptions,
): Promise<RedirectResolveResult> {
  const startUrl = assertXiaohongshuUrl(rawUrl)
  if (!isXiaohongshuShortLinkUrl(startUrl)) {
    return { cookies: [], url: isXiaohongshuNoteUrl(startUrl) ? startUrl : null }
  }

  const fetcher = options.fetcher
  const timeoutMs = options.timeoutMs ?? DEFAULT_RESOLVE_TIMEOUT_MS

  const fromManual = await followRedirectsManually(startUrl, { fetcher, timeoutMs })
  if (fromManual.url) return fromManual

  const fromAuto = await followRedirectsAutomatically(startUrl, { fetcher, timeoutMs })
  return {
    cookies: mergeCookies(fromManual.cookies, fromAuto.cookies),
    url: fromAuto.url,
  }
}

async function followRedirectsManually(
  startUrl: string,
  options: { fetcher: FetchLike; timeoutMs: number },
): Promise<RedirectResolveResult> {
  let current = startUrl
  const cookieJar = new Map<string, XiaohongshuResolveCookie>()

  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop += 1) {
    if (isXiaohongshuNoteUrl(current)) return { cookies: [...cookieJar.values()], url: current }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), options.timeoutMs)
    try {
      const response = await options.fetcher(current, {
        headers: {
          ...RESOLVE_HEADERS,
          ...(cookieJar.size > 0 ? { Cookie: formatCookieHeader([...cookieJar.values()]) } : {}),
        },
          redirect: 'manual',
        signal: controller.signal,
      })
      await response.body?.cancel().catch(() => undefined)

      for (const cookie of readResponseCookies(response, current)) {
        cookieJar.set(`${cookie.domain}|${cookie.path}|${cookie.name}`, cookie)
      }

      const location = response.headers.get('location')
      if (location) {
        current = normalizeXiaohongshuUrl(new URL(location, current).toString())
        if (isXiaohongshuNoteUrl(current)) {
          await warmNoteUrl(current, cookieJar, options)
          return { cookies: [...cookieJar.values()], url: current }
        }
        continue
      }

      const responseUrl = normalizeResponseUrl(response.url, current)
      if (responseUrl && isXiaohongshuNoteUrl(responseUrl)) {
        await warmNoteUrl(responseUrl, cookieJar, options)
        return { cookies: [...cookieJar.values()], url: responseUrl }
      }
      return { cookies: [...cookieJar.values()], url: null }
    } catch {
      return { cookies: [...cookieJar.values()], url: null }
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    cookies: [...cookieJar.values()],
    url: isXiaohongshuNoteUrl(current) ? current : null,
  }
}

async function followRedirectsAutomatically(
  startUrl: string,
  options: { fetcher: FetchLike; timeoutMs: number },
): Promise<RedirectResolveResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs)
  try {
    const response = await options.fetcher(startUrl, {
      headers: RESOLVE_HEADERS,
      redirect: 'follow',
      signal: controller.signal,
    })
    await response.body?.cancel().catch(() => undefined)
    const finalUrl = normalizeResponseUrl(response.url, startUrl)
    return {
      cookies: readResponseCookies(response, finalUrl ?? startUrl),
      url: finalUrl && isXiaohongshuNoteUrl(finalUrl) ? finalUrl : null,
    }
  } catch {
    return { cookies: [], url: null }
  } finally {
    clearTimeout(timer)
  }
}

async function warmNoteUrl(
  noteUrl: string,
  cookieJar: Map<string, XiaohongshuResolveCookie>,
  options: { fetcher: FetchLike; timeoutMs: number },
): Promise<void> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs)
  try {
    const response = await options.fetcher(noteUrl, {
      headers: {
        ...RESOLVE_HEADERS,
        ...(cookieJar.size > 0 ? { Cookie: formatCookieHeader([...cookieJar.values()]) } : {}),
      },
      redirect: 'manual',
      signal: controller.signal,
    })
    await response.body?.cancel().catch(() => undefined)
    for (const cookie of readResponseCookies(response, noteUrl)) {
      cookieJar.set(`${cookie.domain}|${cookie.path}|${cookie.name}`, cookie)
    }
  } catch {
    // Warming is best-effort; the note is asked for with whatever we have.
  } finally {
    clearTimeout(timer)
  }
}

function readResponseCookies(response: Response, pageUrl: string): XiaohongshuResolveCookie[] {
  const host = safeHostname(pageUrl)
  if (!host) return []

  const rawCookies =
    typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : splitSetCookie(response.headers.get('set-cookie'))

  const out: XiaohongshuResolveCookie[] = []
  for (const raw of rawCookies) {
    const parsed = parseSetCookie(raw, host)
    if (parsed) out.push(parsed)
  }
  return out
}

function parseSetCookie(raw: string, fallbackHost: string): XiaohongshuResolveCookie | null {
  const parts = raw.split(';').map((part) => part.trim()).filter(Boolean)
  const [pair, ...attrs] = parts
  if (!pair) return null
  const eq = pair.indexOf('=')
  if (eq <= 0) return null
  const name = pair.slice(0, eq).trim()
  const value = pair.slice(eq + 1).trim()
  if (!name) return null

  let domain = fallbackHost
  let path = '/'
  for (const attr of attrs) {
    const [key, ...rest] = attr.split('=')
    const attrKey = key?.trim().toLowerCase()
    const attrValue = rest.join('=').trim()
    if (attrKey === 'domain' && attrValue) domain = attrValue.replace(/^\./, '')
    if (attrKey === 'path' && attrValue) path = attrValue
  }

  return { domain, name, path, value }
}

function splitSetCookie(header: string | null): string[] {
  if (!header) return []
  // Values joined with ", " are ambiguous with the dates in Expires: a
  // best effort where getSetCookie() is missing.
  return header.split(/,(?=\s*[^;=]+=[^;]+)/).map((part) => part.trim()).filter(Boolean)
}

function formatCookieHeader(cookies: XiaohongshuResolveCookie[]): string {
  return cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')
}

function mergeCookies(
  left: XiaohongshuResolveCookie[],
  right: XiaohongshuResolveCookie[],
): XiaohongshuResolveCookie[] {
  const map = new Map<string, XiaohongshuResolveCookie>()
  for (const cookie of [...left, ...right]) {
    map.set(`${cookie.domain}|${cookie.path}|${cookie.name}`, cookie)
  }
  return [...map.values()]
}

function normalizeResponseUrl(responseUrl: string | undefined, fallback: string): string | null {
  const raw = String(responseUrl ?? '').trim() || fallback
  try {
    return normalizeXiaohongshuUrl(raw)
  } catch {
    return null
  }
}

function safeHostname(url: string): string | null {
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

function uniqueUrls(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (!value || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}
