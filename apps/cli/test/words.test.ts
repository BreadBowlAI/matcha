import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { type OperationName, operations } from '@matcha/protocol';
import { describe, expect, it } from 'vitest';
import { print } from '../src/print.ts';
import { findCommand, groupOf, helpFor, helpForAll, listed, readWords } from '../src/words.ts';

const read = (line: string[], input = '') => {
  const { name, rest } = findCommand(line);
  const file = (path?: string) => (path ? `what is in ${path}` : input);
  return { name, input: readWords(name, rest, file) };
};

describe('reading a command', () => {
  it.each([
    [['look', 't1', '--find', 'price', '--actions'], { tab: 't1', find: 'price', actions: true }],
    [
      ['type', 't1', 'e5', 'green tea', '--enter'],
      { tab: 't1', ref: 'e5', text: 'green tea', enter: true },
    ],
    [['wait', 't1', 'Done', '--seconds=5'], { tab: 't1', text: 'Done', seconds: 5 }],
    [
      ['type', '--why', 'a = b', 't1', 'e5', '--', '--not a flag'],
      { tab: 't1', ref: 'e5', text: '--not a flag', why: 'a = b' },
    ],
    [['network', 't1'], { tab: 't1' }],
    [['network', 't1', 'r4'], { tab: 't1', request: 'r4' }],
    [
      ['a.test/tea?x=1', 'title', 'note=x = y', '--limit', '3'],
      { url: 'a.test/tea?x=1', blanks: ['title', 'note=x = y'], limit: 3 },
    ],
    [['a.test'], { url: 'a.test' }],
    [
      ['localhost:3000', '--env', 'job', 'title'],
      { url: 'localhost:3000', env: 'job', blanks: ['title'] },
    ],
    [
      ['a.test/{1,2}?x={y,z}', 'title', '--env', 'job'],
      {
        ...{ env: 'job', names: ['title'] },
        urls: ['a.test/1?x=y', 'a.test/1?x=z', 'a.test/2?x=y', 'a.test/2?x=z'],
      },
    ],
    [
      ['a.test/1', 'b.test/2', 'title', 'latest version'],
      { urls: ['a.test/1', 'b.test/2'], names: ['title', 'latest version'] },
    ],
    [['read', 'a.test', 'title'], { urls: ['a.test'], names: ['title'] }],
    [['a.test', 'price=4.50'], { url: 'a.test', blanks: ['price=4.50'] }],
    [['at', 'a.test', 'title'], { url: 'a.test', blanks: ['title'] }],
    [['learn', 't1', 'a=1', 'a=2'], { tab: 't1', blanks: ['a=1', 'a=2'] }],
    [['map', 'a.test'], { site: 'a.test' }],
    [
      ['secret', 'new', 'shop', '--site', 'a.com', '--site', 'b.com'],
      { name: 'shop', site: ['a.com', 'b.com'] },
    ],
    [['env', 'new', 'work'], { env: 'work' }],
    [['env', 'close', '--env', 'work'], { env: 'work' }],
    [['env', 'close', 'work'], { env: 'work' }],
    [['click', '--tab', 't1', 'e1'], { tab: 't1', ref: 'e1' }],
    [['sign-in', 'github', 't1'], { secret: 'github', tab: 't1' }],
    [
      ['ask', 'secret', 'Login', '--name', 'x', '--as', 'key'],
      { kind: 'secret', about: 'Login', name: 'x', as: 'key' },
    ],
  ])('%j', (words, input) => {
    expect(read(words).input).toEqual(input);
  });

  it('takes a dash as "read it from standard input", but only for text', () => {
    expect(read(['type', 't1', 'e1', '-'], 'a long\nletter').input).toMatchObject({
      text: 'a long\nletter',
    });
    expect(read(['press', 't1', '-']).input).toMatchObject({ key: '-' });
    const line = ['request', 'https://a.test', '--body', '-', '--header', 'X: -'];
    expect(read(line, '{}').input).toMatchObject({ body: '{}', header: ['X: -'] });
  });

  it('takes a reason with every command', () => {
    for (const line of [['status'], ['ask', 'yes', 'Now?'], ['answer', 'a1']]) {
      expect(read([...line, '--why', 'Because']).input).toMatchObject({ why: 'Because' });
    }
  });

  it.each([
    [['clik', 't1'], /no command "clik"/, 'help'],
    [['secret'], /secret new, secret save, secret share/, 'help secret'],
    [['click', 't1'], /<ref> is missing/, 'help click'],
    [['click', 't1', 'e1', 'e2'], /Too many words: e2/, 'help click'],
    [['click', 't1', 'e1', '--fast'], /no --fast/, 'help click'],
    [['learn', 't1'], /<blanks> is missing/, 'help learn'],
    [['look', 't1', '--max', 'lots'], /needs a number/, 'help look'],
    [['look', 't1', '--find'], /needs a value/, 'help look'],
    [['look', 't1', '--actions=no'], /takes no value/, 'help look'],
  ])('explains what is wrong with %j', (words, message, next) => {
    try {
      read(words);
    } catch (error) {
      expect(error).toMatchObject({ message: expect.stringMatching(message), next });
      return;
    }
    throw new Error('It was accepted.');
  });
});

describe('help', () => {
  const names = Object.keys(operations) as OperationName[];

  it('lists every command once', () => {
    expect([...listed].sort()).toEqual([...names].sort());
    for (const name of names) expect(helpForAll()).toContain(operations[name].usage);
  });

  it('knows the commands that start with one word, so "help env" is not a circle', () => {
    expect(groupOf('env')).toEqual(['env.new', 'env.show', 'env.close', 'env.delete']);
    expect(groupOf('look')).toEqual([]);
  });

  it.each(names)('explains every part of "%s"', (name) => {
    const help = helpFor(name);
    for (const [, word] of operations[name].usage.matchAll(/<(\w+)>/g)) {
      expect(Object.keys(operations[name].input.shape)).toContain(word);
    }
    for (const line of help.split('\n').filter((text) => text.startsWith('  '))) {
      expect(line.trim()).toMatch(/^(<\w+>|--[a-z-]+)( …)? +\S/);
    }
  });
});

describe('an answer', () => {
  it('says which environment a tab is in, unless it is the usual one', () => {
    const tab = { tab: 't1', url: 'https://a.test/', title: 'A' };
    const look = { ...tab, page: '', left_out: 0, hidden: [], notices: [] };
    expect(print('look', look, 'main')).toMatch(/^t1 {2}A {2}https/);
    expect(print('look', look, 'job')).toMatch(/^t1 in job {2}A {2}https/);
  });

  it('suggests commands for the environment it came from', () => {
    const tab = { tab: 't1', url: 'https://a.test/', title: 'A' };
    expect(print('wait', { ...tab, found: true }, 'main')).toMatch(/Next: matcha look t1$/);
    expect(print('wait', { ...tab, found: true }, 'job')).toMatch(/matcha look t1 --env job$/);
    const elsewhere = [{ name: 'github', sites: ['github.com'] }];
    expect(print('secrets', { secrets: [], elsewhere, only_me: 'none' }, 'job')).toContain(
      'matcha secret share github --env job',
    );
    const mine = { secrets: [], elsewhere: [], only_me: 'here' as const };
    expect(print('secrets', mine, 'bank')).toMatch(/matcha ask unlock "<.*>" --env bank\)$/);
  });

  it('says when a link will not open on a phone', () => {
    const near = { ask: 'a1', link: 'http://127.0.0.1:4000/ask/x' };
    expect(print('ask', near, 'main')).toContain('opens on this computer only');
    const far = { ask: 'a1', link: 'https://matcha.example.com/ask/x' };
    expect(print('ask', far, 'main')).not.toContain('this computer');
  });

  it('shows blanks one per line, and what became of them', () => {
    const answer = {
      ...{ url: 'https://a.test/7', values: { title: 'Tea', state: 'Closed', note: 'x' } },
      ...{ more: true, already: ['note'], problems: [], notices: ['Careful.'] },
      changed: [{ name: 'state', from: 'Open', to: 'Closed', did: ['click button "Close"'] }],
      rows: [{ name: 'Cup', price: null }],
    };
    expect(print('at', answer, 'main').split('\n')).toEqual([
      'title: Tea',
      'state: Closed  (was Open. Did: click button "Close")',
      'note: x  (already so, nothing was done)',
      '1. name: Cup',
      '   price: -',
      '1 row.',
      'There may be more: --limit 20',
      '! Careful.',
      'https://a.test/7',
    ]);
  });

  it('shows a map with the exact words to type', () => {
    const blank = { list: false, pages: 2, sure: true, on: '2026-01-01' };
    const page = {
      ...{ address: '/p/{id}', in_address: ['id'], leads_to: ['/s/{seller}'] },
      blanks: [
        { ...blank, name: 'title', can_be: 'any' as const },
        { ...blank, name: 'state', can_be: ['Closed', 'In progress'] },
        { ...blank, name: 'seller', can_be: [], pages: 1, sure: false },
      ],
    };
    expect(print('map', { site: 'a.test', pages: [page] }, 'main').split('\n')).toEqual([
      'a.test/p/{id}',
      '  title  change it: title=…',
      '  state  change it: state=Closed, state="In progress"',
      '  seller  seen on one page only',
      '  leads to /s/{seller}',
    ]);
  });

  it('says that closing also locked', () => {
    const closed = print('env.close', { temporary: false, locked: true }, 'bank');
    expect(closed).toBe('Closed and locked. Its logins and tabs are saved for next time.');
  });
});

describe('the guide', () => {
  const file = (name: string) => readFileSync(resolve(import.meta.dirname, '..', name), 'utf8');
  const lines = [...file('guide.md').matchAll(/(?:^|`)matcha ([^`\n]+)/gm)]
    .map(([, line = '']) => line.replace(/\s+#.*$/, '').replace(/ < \S+$/, ''))
    // These are not in the list, or take words that are not for Matcha.
    .filter((line) => !/^(help|docs|exec)\b/.test(line));

  it('only shows commands that work', () => {
    expect(lines.length).toBeGreaterThan(20);
    for (const line of lines) {
      const words = [...line.matchAll(/(?:"[^"]*"|\S)+/g)].map(([word]) =>
        word.replaceAll('"', ''),
      );
      const { name, input } = read(words, 'text');
      expect(operations[name].input.safeParse(input), line).toMatchObject({ success: true });
    }
  });
});
