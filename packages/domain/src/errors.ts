/**
 * 只用于「编程/数据错误」，不用于用户输入。
 * 用户输入的错误一律返回结果对象，不抛错（见 docs/04-spec-domain.md §2.2）。
 */
export type DomainErrorCode = 'MISSING_ITEM' | 'BAD_TEMPLATE' | 'BAD_ROLE'

export class DomainError extends Error {
  readonly code: DomainErrorCode
  readonly detail?: string

  constructor(code: DomainErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code)
    this.name = 'DomainError'
    this.code = code
    if (detail !== undefined) this.detail = detail
  }
}
