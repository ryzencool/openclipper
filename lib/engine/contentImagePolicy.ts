type ContentImageHint = {
  alt?: string | undefined
  className?: string | undefined
  height?: number | undefined
  role?: string | undefined
  src?: string | undefined
  title?: string | undefined
  width?: number | undefined
}

const DECORATIVE_KEYWORDS = [
  'emoji',
  'emoticon',
  'emotion',
  'qqemoji',
  'sticker',
  '表情',
] as const

const MAX_DECORATIVE_SIDE = 64
const MAX_DECORATIVE_AREA = MAX_DECORATIVE_SIDE * MAX_DECORATIVE_SIDE
const MAX_UNLABELED_EMOJI_SIDE = 48

export function isDecorativeEmojiImage(input: ContentImageHint): boolean {
  const width = positiveNumber(input.width)
  const height = positiveNumber(input.height)
  const hasSmallDimensions = isSmallSquareishImage(width, height, MAX_DECORATIVE_SIDE)
  const structuralText = normalizeHintText([
    input.className,
    input.role,
    input.title,
  ])
  const text = normalizeHintText([input.alt, input.className, input.role, input.src, input.title])

  if (hasDecorativeKeyword(structuralText)) return true
  if (hasDecorativeSourcePath(input.src)) return true
  if (hasSmallDimensions && hasDecorativeKeyword(text)) return true
  if (hasUnlabeledTinyImageDimensions(width, height) && !hasContentfulAlt(input.alt)) return true
  return false
}

function hasDecorativeKeyword(value: string): boolean {
  return DECORATIVE_KEYWORDS.some((keyword) => value.includes(keyword))
}

function hasDecorativeSourcePath(value: string | undefined): boolean {
  const normalized = String(value ?? '').toLowerCase()
  if (!normalized) return false
  return /(?:^|[/?#&=._-])(?:emoji|emoticon|qqemoji|sticker)(?:$|[/?#&=._-])/.test(normalized)
}

function hasUnlabeledTinyImageDimensions(width?: number, height?: number): boolean {
  return isSmallSquareishImage(width, height, MAX_UNLABELED_EMOJI_SIDE)
}

function isSmallSquareishImage(width: number | undefined, height: number | undefined, maxSide: number): boolean {
  if (!width || !height) return false
  if (width > maxSide || height > maxSide) return false
  if (width * height > MAX_DECORATIVE_AREA) return false
  const ratio = width / height
  return ratio >= 0.5 && ratio <= 2
}

function hasContentfulAlt(value: string | undefined): boolean {
  const normalized = String(value ?? '').trim()
  return Boolean(normalized && !['图片', 'image', 'img'].includes(normalized.toLowerCase()))
}

function normalizeHintText(values: Array<string | undefined>): string {
  return values
    .map((value) => String(value ?? '').toLowerCase())
    .join(' ')
}

function positiveNumber(value: number | undefined): number | undefined {
  return Number.isFinite(value) && value !== undefined && value > 0 ? value : undefined
}
