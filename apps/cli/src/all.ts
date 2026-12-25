import { sideBySide } from '@matcha/core';
import { isAddress, type OperationName, operations } from '@matcha/protocol';
import type { Said } from './run.ts';
import { UsageError } from './words.ts';

/** What agents can read in one go. Longer answers are cut off by the program they run in. */
const MOST_LETTERS = 28_000;
const LEAST_LETTERS = 500;

export const allHelp = `matcha all <<'END'
<command>
<command>
END

Carries out several commands at once, one on each line, and gives all answers together.
Lines about the same tab wait for each other, and stop when one does not work.`;

/** A shell does more with these. Here they are most likely a mistake. */
const SHELL = /^(&&?|\|\|?|;|>>?|<|2>&1)$/;

/** Splits lines into words the way a shell does, with quotes and backslashes. */
export function linesOf(text: string): string[][] {
  const lines: string[][] = [];
  let line: string[] = [];
  const end = () => {
    const words = line[0] === 'matcha' ? line.slice(1) : line;
    if (words.length > 0) lines.push(words);
    line = [];
  };
  const parts =
    /(\n)|#[^\n]*|((?:\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[^\s'"\\])+)|[^\S\n]+|(.)/g;
  for (const [, isEnd, word, odd] of text.matchAll(parts)) {
    if (odd) throw new UsageError(`A ${odd} is opened and never closed.`, 'help all');
    if (isEnd) end();
    if (!word || word === '\\\n') continue;
    if (SHELL.test(word)) {
      throw new UsageError(
        `${word} does not work inside "all". Put it after the last END, or use --find.`,
        'help all',
      );
    }
    line.push(plain(word));
  }
  end();
  return lines;
}

const plain = (word: string) =>
  word.replace(
    /\\([\s\S])|'([^']*)'|"((?:\\[\s\S]|[^"\\])*)"/g,
    (_, one?: string, exact?: string, quoted?: string) =>
      one ??
      exact ??
      (quoted ?? '').replace(/\\(["\\$`\n])/g, (_all, sign) => (sign === '\n' ? '' : sign)),
  );

/** Looking does no harm, also when something went wrong before it. */
const isAct = ([first = '']: string[]) =>
  !(first in operations && operations[first as OperationName].kind === 'read');

const TAB = /^t\d+$/;
const shown = (words: string[]) =>
  words.map((word) => (/^[\w@%+=:,./?&~-]+$/.test(word) ? word : `"${word}"`)).join(' ');

/** Which site a line is about, as far as its words say. */
function siteOf([first]: { words: string[] }[]): string {
  const address = first?.words.find(isAddress);
  return address
    ? address.replace(/^\w+:\/\//, '').replace(/[/?#].*$/s, '')
    : shown(first?.words ?? []);
}

/** Carries out lines at the same time. `one` does a single line, in at most so many letters. */
export async function all(
  text: string,
  one: (words: string[], most: number) => Promise<Said | undefined>,
): Promise<Said> {
  const lines = linesOf(text).map((words, at) => ({ words, at }));
  if (lines.length === 0) throw new UsageError('There are no commands to carry out.', 'help all');
  const jobs = Map.groupBy(lines, ({ words, at }) => words.find((word) => TAB.test(word)) ?? at);
  const most = Math.max(LEAST_LETTERS, Math.floor(MOST_LETTERS / lines.length));
  const answers: Said[] = [];
  await sideBySide([...jobs.values()], siteOf, async (job) => {
    let isStuck = false;
    for (const { words, at } of job) {
      answers[at] =
        isStuck && isAct(words)
          ? { err: 'Not done, because a line before it did not work in this tab.', code: 1 }
          : ((await one(words, most)) ?? { err: 'This one only works by itself.', code: 2 });
      isStuck ||= answers[at].code > 0;
    }
  });
  const out = lines
    .map(({ words, at }) => [`=== ${shown(words)}`, answers[at]?.out, answers[at]?.err])
    .map((parts) => parts.filter((part) => part !== undefined).join('\n'))
    .join('\n\n');
  return { out, code: Math.max(...answers.map(({ code }) => code)) };
}
