type WechatArticleErrorCode =
  | 'CAPTURE_BLOCKED'
  | 'CAPTURE_CACHE_MISS'
  | 'CAPTURE_FAILED'
  | 'CONTENT_EXPIRED'
  | 'CONTENT_NOT_FOUND'
  | 'INVALID_WECHAT_URL'
  | 'TITLE_NOT_FOUND'
  | 'WECHAT_VERIFICATION_BLOCKED'

export class WechatArticleToMarkdownError extends Error {
  readonly code: WechatArticleErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: WechatArticleErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'WechatArticleToMarkdownError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}
