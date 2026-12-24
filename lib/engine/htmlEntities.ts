// Small HTML entity decoder for plain-text fields that some APIs return still
// HTML-escaped (e.g. Bilibili video descriptions: `can&#39;t`, `&amp;t=54s`).
// Decodes once; unknown named entities are left untouched. `&lt;`/`&gt;` stay
// escaped so decoded text can never turn into raw HTML inside the markdown.
const NAMED: Record<string, string> = {
  amp: '&',
  apos: "'",
  hellip: '…',
  ldquo: '“',
  lsquo: '‘',
  mdash: '—',
  middot: '·',
  nbsp: ' ',
  ndash: '–',
  quot: '"',
  rdquo: '”',
  rsquo: '’',
}

export function decodeBasicHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10)
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 60 || code === 62) return match
      return String.fromCodePoint(code)
    }
    return NAMED[body.toLowerCase()] ?? match
  })
}
