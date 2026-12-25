// A site's JSON, whose shape is only a hope: each gives what was asked for, or
// an empty one.
export type Json = Record<string, unknown>
export const obj = (value: unknown): Json => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {})
export const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
export const str = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')

/**
 * The JSON value that follows `marker` (`window.__INITIAL_STATE__=`) in the
 * page's source, by matching its brackets; null when there's none.
 */
export function jsonAfter(source: string, marker: string | RegExp): any {
  let start: number
  if (typeof marker === 'string') {
    const at = source.indexOf(marker)
    if (at < 0) return null
    start = at + marker.length
  } else {
    const match = marker.exec(source)
    if (!match) return null
    start = match.index + match[0].length
  }
  while (start < source.length && source[start] !== '{' && source[start] !== '[') {
    if (!/[\s=:(]/.test(source[start])) return null
    start++
  }
  let depth = 0
  let quote = ''
  for (let i = start; i < source.length; i++) {
    const c = source[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'") quote = c
    else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') {
      depth--
      if (depth === 0) {
        const raw = source.slice(start, i + 1)
        try {
          return JSON.parse(raw)
        } catch {
          try {
            // `undefined` where JSON wants a value (Vue/Nuxt states).
            return JSON.parse(raw.replace(/:\s*undefined\b/g, ':null'))
          } catch {
            return null
          }
        }
      }
    }
  }
  return null
}
