// WeChat (and other editors) render inline math as small images whose alt text
// is the formula source: "Y", "E/P", "R^2", "(E/P - Y)", "50%", "20%–40%".
// Those images belong to the sentence, so layout fixes that turn images
// into blocks must leave them inline.
const FORMULA_ALT_RE =
  /^(?=.*(?:[A-Za-z\u0391-\u03c9]|\d))[A-Za-z0-9\u0391-\u03c9\s\\^_{}()[\]/+\-*=<>|.,'%′–—]{1,60}$/u
const FORMULA_SYMBOL_OPERATOR_RE = /[\\^_{}/=+<>|%–—]/
// " - " is subtraction only when both sides are short formula terms, not
// caption credits ("Jesus - es.Jesus.net", "Photo - Reuters").
const FORMULA_MINUS_RE =
  /(?:^|[^A-Za-z0-9])([A-Za-z0-9\\^_{}()[\]/*]{1,12})\s-\s([A-Za-z0-9\\^_{}()[\]/*]{1,12})(?:[^A-Za-z0-9]|$)/g
const LONG_WORD_RE = /^[A-Za-z]{4,}$/
const FILE_NAME_ALT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp)(?:\|\d+(?:px)?)?$/i
// Photo credits often put a site name in the alt ("Jesus - es.Jesus.net").
const DOMAIN_LIKE_ALT_RE = /\b[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.(?!png\b|jpe?g\b|gif\b|webp\b|svg\b|bmp\b)[A-Za-z]{2,}\b/i

function hasFormulaMinus(value: string): boolean {
  FORMULA_MINUS_RE.lastIndex = 0
  for (const match of value.matchAll(FORMULA_MINUS_RE)) {
    if (!LONG_WORD_RE.test(match[1] ?? '') && !LONG_WORD_RE.test(match[2] ?? '')) return true
  }
  return false
}

// A one-letter alt ("Y") only reads as a formula when text sits on both sides
// of the image; at a line edge it is as likely a placeholder alt ("a").
export function isInlineFormulaImageAlt(alt: string, { singleLetter = true }: { singleLetter?: boolean } = {}): boolean {
  const value = alt.trim()
  if (!FORMULA_ALT_RE.test(value) || FILE_NAME_ALT_RE.test(value) || DOMAIN_LIKE_ALT_RE.test(value)) return false
  return (singleLetter && value.length === 1) || FORMULA_SYMBOL_OPERATOR_RE.test(value) || hasFormulaMinus(value)
}

// Alt text of a markdown image ("![alt](src)" possibly followed by a comment).
export function markdownImageAlt(image: string): string {
  const match = /^!\[((?:\\.|[^\]\\])*)\]/.exec(image.trim())
  return (match?.[1] ?? '').replace(/\\(.)/g, '$1')
}
