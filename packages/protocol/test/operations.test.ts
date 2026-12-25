import { expect, it } from 'vitest';
import { commandIn } from '../src/index.ts';

it.each([
  ['main', 'look t1', 'look t1'],
  ['job', 'look t1', 'look t1 --env job'],
  ['job', 'secret share github', 'secret share github --env job'],
  // These know where to go already, or do not care.
  ['job', 'secret share github --env other', 'secret share github --env other'],
  ['job', 'env new job', 'env new job'],
  ['job', 'answer aB3xK', 'answer aB3xK'],
  ['job', 'help request', 'help request'],
  ['job', 'status', 'status'],
])('in %s, "%s" is suggested as "%s"', (env, command, suggested) => {
  expect(commandIn(env, command)).toBe(suggested);
});
