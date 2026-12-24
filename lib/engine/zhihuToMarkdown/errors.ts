type ZhihuErrorCode =
  | 'CAPTURE_BLOCKED'
  | 'CAPTURE_FAILED'
  | 'CONTENT_NOT_FOUND'
  | 'INVALID_ZHIHU_URL'
  | 'LOGIN_WALL'
  | 'TITLE_NOT_FOUND'

export class ZhihuToMarkdownError extends Error {
  readonly code: ZhihuErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: ZhihuErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'ZhihuToMarkdownError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}
