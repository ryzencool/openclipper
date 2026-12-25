/**
 * Links with a video or sound, as `media` in site.json writes them: a host,
 * which covers its subdomains, and a path in which `*` is one or more of any
 * character. `source` gives them as the one regular expression the app's menus
 * decide by, so it uses only what Rust's `regex` knows too.
 */
export function source(patterns: string[]): string {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const paths = new Map<string, string[]>()
  for (const pattern of patterns) {
    const slash = pattern.indexOf('/')
    const host = pattern.slice(0, slash)
    paths.set(host, [...(paths.get(host) ?? []), pattern.slice(slash).split('*').map(escape).join('[^?#]+')])
  }
  return `^https?://([^/?#]+\\.)?(${[...paths].map(([host, some]) => `${escape(host)}(${some.join('|')})`).join('|')})`
}

export function onMedia(patterns: string[], url: string): boolean {
  return patterns.length > 0 && new RegExp(source(patterns), 'i').test(url)
}
