type XiaohongshuErrorCode =
  | 'CAPTURE_BLOCKED'
  | 'CAPTURE_FAILED'
  | 'CONTENT_NOT_FOUND'
  | 'INVALID_XIAOHONGSHU_URL'
  | 'LOGIN_WALL'
  | 'UNSUPPORTED_CONTENT_TYPE'

export class XiaohongshuToMarkdownError extends Error {
  readonly code: XiaohongshuErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: XiaohongshuErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'XiaohongshuToMarkdownError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}
