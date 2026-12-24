import { fetchWithTimeout, type FetchLike } from '../net/fetchWithTimeout.ts'
import { retryOnce } from '../net/retry.ts'
import { BilibiliToMarkdownError } from './errors.ts'
import { normalizeBilibiliUrl } from './url.ts'

// The public web APIs bilibili.com's own pages call: no signing, no
// fingerprint parameters, no captcha handling.
const DYNAMIC_DETAIL_URL = 'https://api.bilibili.com/x/polymer/web-dynamic/v1/detail'
const ARTICLE_VIEW_URL = 'https://api.bilibili.com/x/article/view'
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const DEFAULT_TIMEOUT_MS = 20_000
const B23_TIMEOUT_MS = 10_000

// Risk control answers (-352 risk check failed, -412 request intercepted):
// stop, never retry, never work around.
const RISK_CODES = new Set([-352, -412])
// "Too frequent" answers: stop.
const TOO_FREQUENT_CODES = new Set([-509, -799])
const RETRY_DELAY_MS = 3_000
// Deleted, hidden or missing content.
const NOT_FOUND_CODES = new Set([-404, 4101131, 4101152, 4128002])

export type BilibiliApiOptions = {
  fetcher: FetchLike
  timeoutMs?: number
}

type ApiEnvelope = { code?: unknown; data?: unknown; message?: unknown }

/** `data.item` of the dynamic-detail API (opus style), for a dynamic / opus id. */
export async function fetchBilibiliDynamic(id: string, options: BilibiliApiOptions): Promise<Record<string, unknown>> {
  const url = `${DYNAMIC_DETAIL_URL}?id=${encodeURIComponent(id)}&features=itemOpusStyle`
  const data = await getApiData(url, { id, kind: 'dynamic' }, options)
  const item = (data as { item?: unknown } | null)?.item
  if (!item || typeof item !== 'object') {
    throw new BilibiliToMarkdownError('CONTENT_NOT_FOUND', 'dynamic detail has no item', { id })
  }
  return item as Record<string, unknown>
}

const OPUS_PAGE_URL = 'https://www.bilibili.com/opus/'

/**
 * The public opus web page (server-rendered `window.__INITIAL_STATE__`), for an
 * opus / dynamic id. One plain GET, no signing.
 */
export async function fetchBilibiliOpusPage(id: string, options: BilibiliApiOptions): Promise<string> {
  const url = `${OPUS_PAGE_URL}${encodeURIComponent(id)}`
  const context = { id, kind: 'opus page' }
  return await retryOnce(async () => {
    const response = await fetchWithTimeout(
      options.fetcher,
      url,
      {
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9',
          'User-Agent': USER_AGENT,
        },
      },
      options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    )
    if (response.status === 412) {
      throw new BilibiliToMarkdownError('CAPTURE_BLOCKED', 'bilibili request intercepted (HTTP 412)', context)
    }
    if (!response.ok) throw httpError(response.status)
    return await response.text()
  }, RETRY_DELAY_MS)
}

/** `data` of the column (专栏) view API, for a cv id. */
export async function fetchBilibiliArticle(id: string, options: BilibiliApiOptions): Promise<Record<string, unknown>> {
  const data = await getApiData(`${ARTICLE_VIEW_URL}?id=${encodeURIComponent(id)}`, { id, kind: 'article' }, options)
  if (!data || typeof data !== 'object') {
    throw new BilibiliToMarkdownError('CONTENT_NOT_FOUND', 'article view has no data', { id })
  }
  return data as Record<string, unknown>
}

/**
 * Where a b23.tv short link points (normalized), read from its redirect
 * without following it; null when it cannot be resolved.
 */
export async function resolveB23Url(url: string, options: { fetcher: FetchLike }): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(
      options.fetcher,
      url,
      { headers: { 'User-Agent': USER_AGENT }, redirect: 'manual' },
      B23_TIMEOUT_MS,
    )
    const location = response.headers.get('location')
    await response.body?.cancel().catch(() => undefined)
    if (response.status < 300 || response.status >= 400 || !location) return null
    return normalizeBilibiliUrl(new URL(location, url).toString())
  } catch {
    return null
  }
}

async function getApiData(
  url: string,
  context: { id: string; kind: string },
  options: BilibiliApiOptions,
): Promise<unknown> {
  const envelope = await retryOnce(() => requestJson(url, context, options), RETRY_DELAY_MS)
  const code = typeof envelope.code === 'number' ? envelope.code : Number(envelope.code)
  const message = typeof envelope.message === 'string' ? envelope.message : ''
  if (code === 0) return envelope.data
  if (TOO_FREQUENT_CODES.has(code)) {
    throw new BilibiliToMarkdownError('RATE_LIMITED', `bilibili ${context.kind} api busy (${code} ${message})`, {
      ...context,
      code,
    })
  }
  if (RISK_CODES.has(code)) {
    throw new BilibiliToMarkdownError('CAPTURE_BLOCKED', `bilibili ${context.kind} api risk control (${code} ${message})`, {
      ...context,
      code,
    })
  }
  if (NOT_FOUND_CODES.has(code)) {
    throw new BilibiliToMarkdownError('CONTENT_NOT_FOUND', `bilibili content unavailable (${code} ${message})`, {
      ...context,
      code,
    })
  }
  throw new BilibiliToMarkdownError('FETCH_FAILED', `bilibili api error (${code} ${message})`, { ...context, code })
}

async function requestJson(
  url: string,
  context: { id: string; kind: string },
  options: BilibiliApiOptions,
): Promise<ApiEnvelope> {
  const response = await fetchWithTimeout(
    options.fetcher,
    url,
    {
      headers: {
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://www.bilibili.com/',
        'User-Agent': USER_AGENT,
      },
    },
    options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  )
  if (response.status === 412) {
    throw new BilibiliToMarkdownError('CAPTURE_BLOCKED', 'bilibili request intercepted (HTTP 412)', { ...context })
  }
  if (!response.ok) throw httpError(response.status)
  const text = await response.text()
  try {
    return JSON.parse(text) as ApiEnvelope
  } catch {
    // An HTML answer here is a verification / captcha page.
    throw new BilibiliToMarkdownError('CAPTURE_BLOCKED', 'bilibili api answered with a non-JSON page', { ...context })
  }
}

function httpError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status}`), { status })
}
