/** What went wrong, in words an agent can act on. See docs/04-commands.md. */
export const errorCodes = [
  'BAD_INPUT',
  'NOT_FOUND',
  'NOT_ALLOWED',
  'NEEDS_PERSON',
  'LOCKED',
  'PERSON_BUSY',
  'NOT_SUPPORTED',
  'ENV_BUSY',
  'REF_STALE',
  'LOGIN_EXPIRED',
  'SITE_CHANGED',
  'NOT_DONE',
  'INTERNAL',
] as const;

export type ErrorCode = (typeof errorCodes)[number];

interface Options extends ErrorOptions {
  /** The command that gets the agent unstuck, like "look t1". */
  next?: string | undefined;
}

export class MatchaError extends Error {
  readonly code: ErrorCode;
  readonly next: string | undefined;

  constructor(code: ErrorCode, message: string, { next, ...options }: Options = {}) {
    super(message, options);
    this.name = 'MatchaError';
    this.code = code;
    this.next = next;
  }
}
