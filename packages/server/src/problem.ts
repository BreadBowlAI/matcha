import { MatchaError } from '@matcha/protocol';

export const BROKEN = 'Something went wrong inside Matcha.';

export function problem(error: unknown): {
  error: { code: string; message: string; next?: string };
} {
  if (error instanceof MatchaError) {
    const { code, message, next } = error;
    return { error: { code, message, ...(next && { next }) } };
  }
  return { error: { code: 'INTERNAL', message: BROKEN } };
}
