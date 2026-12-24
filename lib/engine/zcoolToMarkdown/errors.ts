type ZcoolErrorCode =
  | 'CONTENT_NOT_FOUND'
  | 'FETCH_FAILED'
  | 'INVALID_ZCOOL_URL'
  | 'PASSWORD_PROTECTED'

export class ZcoolToMarkdownError extends Error {
  readonly code: ZcoolErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: ZcoolErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'ZcoolToMarkdownError'
    this.code = code
    if (details !== undefined) this.details = details
  }
}
