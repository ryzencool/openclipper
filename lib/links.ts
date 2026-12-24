/**
 * Links with a video or sound, as `media` in site.json writes them: a host,
 * which covers its subdomains, and a path in which `*` is one or more of any
 * character. `source` gives one as the regular expression the app's menus
 * decide by, so it uses only what Rust's `regex` knows too.
 */
export function source(pattern: string): string {
  const slash = pattern.indexOf('/')
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const path = pattern.slice(slash).split('*').map(escape).join('[^?#]+')
  return `^https?://([^/?#]+\\.)?${escape(pattern.slice(0, slash))}${path}`
}

export function onMedia(patterns: string[], url: string): boolean {
  return patterns.some((pattern) => new RegExp(source(pattern), 'i').test(url))
}
