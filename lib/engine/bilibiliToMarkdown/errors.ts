type BilibiliErrorCode =
  | 'CAPTURE_BLOCKED'
  | 'CONTENT_NOT_FOUND'
  | 'DOMAIN_PAUSED'
  | 'FETCH_FAILED'
  | 'INVALID_BILIBILI_URL'
  | 'METADATA_FAILED'
  | 'RATE_LIMITED'

export class BilibiliToMarkdownError extends Error {
  readonly code: BilibiliErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: BilibiliErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'BilibiliToMarkdownError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}
