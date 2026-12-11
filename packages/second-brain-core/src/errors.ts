export type ErrorCode =
  | 'INVALID_PATH'
  | 'OUTSIDE_ROOT'
  | 'FORBIDDEN_PATH'
  | 'NOT_FOUND'
  | 'ALREADY_EXISTS'
  | 'CONFLICT'
  | 'MISSING_PRECONDITION'
  | 'TOO_LARGE'
  | 'INVALID_FRONTMATTER'
  | 'INVALID_ROOT'
  | 'INVALID_CONFIG'
  | 'INVALID_METADATA'
  | 'APPROVAL_REQUIRED'
  | 'IO_ERROR';

export class SecondBrainError extends Error {
  code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'SecondBrainError';
    this.code = code;
  }
}
