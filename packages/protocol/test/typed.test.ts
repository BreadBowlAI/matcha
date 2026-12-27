import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { commandIn, inQuotes, typed } from '../src/index.ts';

const SAY = 'console.log(JSON.stringify(process.argv.slice(1)))';
/** What a program gets when someone puts this in a terminal. */
const arrives = (words: string) =>
  JSON.parse(
    execFileSync('sh', ['-c', `"$0" -e '${SAY}' -- ${words}`, process.execPath], {
      encoding: 'utf8',
    }),
  );

// A site picks the names of its buttons.
it.each([
  'Buy',
  'Green tea > Buy',
  'Buy the $20 ticket?',
  '$(echo no)',
  '`echo no`',
  'Say "hi"',
  "It's $5",
  'back\\slash',
  '~',
  'a;echo no',
  'a|cat',
  '*',
  '',
])('%s arrives as it is', (text) => {
  const all = [text, text, `name=${text}`];
  expect(arrives(`${typed(text)} ${inQuotes(text)} name=${inQuotes(text)}`)).toEqual(all);
});

// It picks its addresses too. A browser writes a space in them as %20.
it.each(['$(id)', '$(echo$IFS-no)', '`id`', "'$(id)'", '|cat', ';id', '&x=1', '"$(id)"', '#$(id)'])(
  'an address with %s in it arrives as it is',
  (part) => {
    const address = `https://a.test/b${part}`;
    expect(arrives(commandIn('main', `go t1 ${address}`))).toEqual(['go', 't1', address]);
  },
);
