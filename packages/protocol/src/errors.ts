/** What went wrong, in words an agent can act on. See docs/04-agent-api.md. */
export const errorCodes = [
  'BAD_INPUT',
  'NOT_FOUND',
  'NOT_ALLOWED',
  'NEEDS_APPROVAL',
  'NOT_SUPPORTED',
  'ENV_BUSY',
  'REF_STALE',
  'LOGIN_EXPIRED',
  'SITE_CHANGED',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof errorCodes)[number];

export class MatchaError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'MatchaError';
    this.code = code;
  }
}
