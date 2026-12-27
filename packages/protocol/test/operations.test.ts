import { expect, it } from 'vitest';
import { checkFormat, commandIn, isDone, type OperationName, operations } from '../src/index.ts';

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
  // In a terminal, & would start a second command.
  ['main', 'open shop.com/tea?a=1&b=2', "open 'shop.com/tea?a=1&b=2'"],
  ['job', 'download https://a.com/x?y', "download 'https://a.com/x?y' --env job"],
  ['main', "open 'shop.com/tea?a=1'", "open 'shop.com/tea?a=1'"],
  // And a site picks its own addresses, so none of them may run anything.
  ['main', 'go t1 https://a.com/b=$(id)', "go t1 'https://a.com/b=$(id)'"],
  ['main', "go t1 https://a.com/$(id)'", "go t1 'https://a.com/$(id)'\\'''"],
  ['main', 'go t1 https://a.com/b|sh', "go t1 'https://a.com/b|sh'"],
  ['main', 'open $(id).a.com/b', "open '$(id).a.com/b'"],
  ['main', 'open a.com/b/`id`', "open 'a.com/b/`id`'"],
  ['main', 'open https://a.com/b-c_d/e.html', 'open https://a.com/b-c_d/e.html'],
  // In double quotes a terminal makes "0.50" of this.
  ['main', 'learn t1 price="$20.50" size=<size>', "learn t1 price='$20.50' size=<size>"],
  ['main', 'ask yes "why $(id).a.com needs it"', "ask yes 'why $(id).a.com needs it'"],
  ['main', 'ask yes "Is a.com/b?c=1 fine"', 'ask yes "Is a.com/b?c=1 fine"'],
])('in %s, "%s" is suggested as "%s"', (env, command, suggested) => {
  expect(commandIn(env, command)).toBe(suggested);
});

it.each(Object.keys(operations) as OperationName[])(
  '%s refuses a field it does not know, and never just leaves it out',
  (name) => {
    const { error } = operations[name].input.safeParse({ not_known: true });
    expect(error?.issues.at(-1)?.message).toContain('not_known');
  },
);

it.each([
  [{}, true],
  [{ signed_in: true }, true],
  [{ signed_in: false }, false],
  [{ found: false }, false],
  [{ state: 'done' }, true],
  [{ state: 'no' }, false],
  [{ state: 'waiting' }, false],
  [{ problems: [] }, true],
  [{ problems: [{ name: 'price', problem: 'Not here.' }] }, false],
  // The word is on the page that comes with it.
  [{ problems: [{ name: 'price', problem: 'Not learned.', shown: true }] }, true],
  [{ pages: [{ problems: [] }, { problems: [{ shown: false }] }] }, false],
  [{ pages: [{ page: 'a.test/{name}' }] }, true],
])('says whether all of it is done: %j is %s', (output, expected) => {
  expect(isDone(output)).toBe(expected);
});

it('knows when a newer Matcha saved something', () => {
  expect(() => checkFormat(2, 1, 'this file')).toThrow('A newer Matcha made this file. Update');
  // The first files had no number.
  for (const found of [1, undefined])
    expect(() => checkFormat(found, 1, 'this file')).not.toThrow();
});

it("takes a secret's name also the way that other text has it", () => {
  const nameIn = (secret: string) =>
    operations.fill.input.parse({ tab: 't1', ref: 'e1', secret }).secret;
  expect(nameIn('github')).toBe('github');
  expect(nameIn('[secret: github]')).toBe('github');
  expect(operations['sign-in'].input.parse({ secret: '[secret: github]' }).secret).toBe('github');
});
