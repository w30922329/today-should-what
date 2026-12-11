export type ErrorCode =
  | 'BAD_REQUEST'
  | 'UNKNOWN_USER'
  | 'UPSTREAM_TIMEOUT'
  | 'UPSTREAM_FAILED'
  | 'IMAGE_INVALID'
  | 'IMAGE_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'NOT_CONFIGURED'
  | 'INTERNAL'

const STATUS: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  UNKNOWN_USER: 401,
  UPSTREAM_TIMEOUT: 504,
  UPSTREAM_FAILED: 502,
  IMAGE_INVALID: 400,
  IMAGE_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  NOT_CONFIGURED: 503,
  INTERNAL: 500,
}

/**
 * 统一错误。message 必须是能直接给用户看的中文，
 * 不带英文字段名、不带栈（docs/04-spec.md §2.2）。
 */
export class ApiError extends Error {
  readonly code: ErrorCode
  readonly status: number

  constructor(code: ErrorCode, message: string) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = STATUS[code]
  }

  toBody(isProd: boolean) {
    return { error: { code: this.code, message: this.message } }
  }
}
