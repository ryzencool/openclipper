// Sites wrap outbound links in their own redirect page (link.zhihu.com/?target=,
// link.juejin.cn/?target=, weibo.cn/sinaurl?u=, ...). The real destination is
// already in the query string, so it is decoded locally; nothing is fetched.
// Only rewrites when the decoded value is a plain http(s) URL.

type RedirectRule = {
  host: RegExp
  path?: RegExp
  param: string
  // Extra query parameters that must match (e.g. one share mode of a page).
  query?: Readonly<Record<string, RegExp>>
}

const REDIRECT_RULES: readonly RedirectRule[] = [
  { host: /^link\.zhihu\.com$/i, param: 'target' },
  { host: /^link\.juejin\.cn$/i, param: 'target' },
  { host: /^link\.csdn\.net$/i, param: 'target' },
  { host: /^gitee\.com$/i, param: 'target', path: /^\/link\/?$/i },
  { host: /^(?:www\.)?jianshu\.com$/i, param: 'url', path: /^\/go-wild\/?$/i },
  { host: /^(?:www\.)?oschina\.net$/i, param: 'url', path: /^\/action\/GoToLink\/?$/i },
  { host: /^(?:m\.)?weibo\.cn$/i, param: 'u', path: /^\/sinaurl\/?$/i },
  { host: /^(?:www\.)?weibo\.com$/i, param: 'u', path: /^\/sinaurl\/?$/i },
  { host: /^c\.pc\.qq\.com$/i, param: 'pfurl', path: /^\/(?:middlem|middleb|middlect|ios)\.html$/i },
  // QQ Mail's in-app reader for a shared WeChat article.
  {
    host: /^wx\.mail\.qq\.com$/i,
    param: 'url',
    path: /^\/home\/index\/?$/i,
    query: { t: /^article_reading_share$/i },
  },
  { host: /^(?:www\.)?douban\.com$/i, param: 'url', path: /^\/link2\/?$/i },
]

const CANDIDATE_RE =
  /https?:\/\/(?:link\.zhihu\.com|link\.juejin\.cn|link\.csdn\.net|gitee\.com\/link|(?:www\.)?jianshu\.com\/go-wild|(?:www\.)?oschina\.net\/action\/GoToLink|(?:m\.)?weibo\.cn\/sinaurl|(?:www\.)?weibo\.com\/sinaurl|c\.pc\.qq\.com\/(?:middlem|middleb|middlect|ios)\.html|wx\.mail\.qq\.com\/home\/index|(?:www\.)?douban\.com\/link2)[^\s)\]>"'<]*/gi

const WRAPPED_LINK_RE = new RegExp(String.raw`(?<!!)\[([^\]\n]*)\]\((` + CANDIDATE_RE.source + String.raw`)\)`, 'gi')

function unwrapRedirectUrl(rawUrl: string): string {
  return resolveRedirect(rawUrl).url
}

// `broken` marks a wrapper whose target is not an address at all
// ("https://……", a placeholder typed in the post): it has nowhere to go.
function resolveRedirect(rawUrl: string): { broken: boolean; url: string } {
  const unchanged = { broken: false, url: rawUrl }
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return unchanged
  }
  const rule = REDIRECT_RULES.find(
    (candidate) =>
      candidate.host.test(url.hostname) &&
      (!candidate.path || candidate.path.test(url.pathname)) &&
      Object.entries(candidate.query ?? {}).every(([name, pattern]) => pattern.test(url.searchParams.get(name) ?? '')),
  )
  if (!rule) return unchanged
  const target = url.searchParams.get(rule.param)?.trim()
  if (!target) return unchanged
  // Some wrappers encode twice (`https%253A%252F%252F`).
  const decoded = /^https?%3a/i.test(target) ? safeDecode(target) : target
  const normalized = decoded.replace(/^(https?:)\/(?!\/)/i, '$1//')
  try {
    const parsed = new URL(normalized)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return unchanged
    if (/\s/.test(normalized)) return unchanged
  } catch {
    return { broken: /^https?:\/\//i.test(normalized), url: rawUrl }
  }
  // Keep markdown-sensitive characters escaped so the link syntax stays valid.
  return { broken: false, url: normalized.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20') }
}

// Rewrites redirect wrappers in link targets and bare URLs of one markdown
// line; inline code spans are left untouched.
export function unwrapRedirectLinksInLine(line: string): string {
  if (!CANDIDATE_RE.test(line)) return line
  CANDIDATE_RE.lastIndex = 0
  return line
    .split(/(`+[^`]*?`+)/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part
            // A link whose wrapper target is not an address keeps only its label.
            .replace(WRAPPED_LINK_RE, (match, label: string, href: string) => (resolveRedirect(href).broken ? label : match))
            .replace(CANDIDATE_RE, (match) => unwrapRedirectUrl(match)),
    )
    .join('')
}

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}
