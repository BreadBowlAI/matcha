import { MatchaError } from './errors.ts';

/**
 * Everything that Matcha saves says which format it has. So an older Matcha that finds something
 * newer stops and says so, instead of getting it wrong or losing a part of it.
 */
export function checkFormat(found: unknown, known: number, what: string): void {
  if (typeof found === 'number' && found > known) {
    throw new MatchaError('NOT_SUPPORTED', `A newer Matcha made ${what}. Update this one.`);
  }
}
