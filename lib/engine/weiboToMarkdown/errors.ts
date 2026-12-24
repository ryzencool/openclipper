type WeiboErrorCode =
  | 'CAPTURE_BLOCKED'
  | 'CAPTURE_FAILED'
  | 'CONTENT_NOT_FOUND'
  | 'FETCH_FAILED'
  | 'INVALID_WEIBO_URL'

export class WeiboToMarkdownError extends Error {
  readonly code: WeiboErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: WeiboErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'WeiboToMarkdownError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}
