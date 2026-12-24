type DouyinErrorCode =
  | 'CONTENT_NOT_FOUND'
  | 'FETCH_FAILED'
  | 'INVALID_DOUYIN_URL'
  | 'UNSUPPORTED_CONTENT_TYPE'
  | 'VIDEO_NOT_FOUND'

export class DouyinToMarkdownError extends Error {
  readonly code: DouyinErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: DouyinErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'DouyinToMarkdownError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}
