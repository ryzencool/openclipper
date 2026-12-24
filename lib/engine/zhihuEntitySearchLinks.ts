// Zhihu auto-links keywords in answers/articles to its own search: the newer
// "知乎直答" form (zhida.zhihu.com/search?…&zhida_source=entity) and the older
// www.zhihu.com/search?q=…&search_source=Entity. Those links are added by the site,
// not the author, so they are rendered as plain text. Only links carrying the
// entity marker are touched; a search link the author wrote stays a link.

const ENTITY_LINK_RE =
  /(?<!!)\[((?:\\.|[^\]\\\n])*)\]\((https?:\/\/(?:zhida|www)\.zhihu\.com\/search\?[^)\s]*)(?:\s+"[^"\n]*")?\)/g

function isZhihuEntitySearchUrl(rawUrl: string): boolean {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    return false
  }
  if (url.pathname !== '/search') return false
  if (/^zhida\.zhihu\.com$/i.test(url.hostname)) return /^entity$/i.test(url.searchParams.get('zhida_source') ?? '')
  if (/^www\.zhihu\.com$/i.test(url.hostname)) {
    return [url.searchParams.get('search_source'), url.searchParams.get('hybrid_search_source')].some((value) =>
      /^entity$/i.test(value ?? ''),
    )
  }
  return false
}

export function unlinkZhihuEntitySearchLinks(markdown: string): string {
  if (!markdown.includes('zhihu.com/search?')) return markdown
  return markdown.replace(ENTITY_LINK_RE, (match, text: string, url: string) =>
    isZhihuEntitySearchUrl(url) ? text : match,
  )
}
