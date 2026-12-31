import { sideBySide } from '@matcha/core';
import { isAddress, type OperationName, operations, typed } from '@matcha/protocol';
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
Lines about the same tab wait for each other, and stop when one does not work.
"new" is the tab that a line above opens: "open a.test", and then "screenshot new".`;

/** A shell does more with these. Here they are most likely a mistake. */
const SHELL = /^(&&?|\|\|?|;|>>?|<|2>&1)$/;

/** Splits lines into words the way a shell does, with quotes and backslashes. */
export function linesOf(
  text: string,
  instead = 'Put it after the last END, or use --find.',
): string[][] {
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
        `${word} does not work between commands like these. ${instead}`,
        'help all',
      );
    }
    line.push(...spread(word).map(plain));
  }
  end();
  return lines;
}

/** One piece of a word: something in quotes, or one letter. */
const PIECE = /\\[\s\S]|'[^']*'|"(?:\\[\s\S]|[^"\\])*"|[\s\S]/g;

/** number={7,8} is two words, like in a shell. Not in quotes, and not when there is no comma. */
function spread(word: string): string[] {
  const pieces: string[] = word.match(PIECE) ?? [];
  for (const [from, sign] of pieces.entries()) {
    const choices = sign === '{' ? choicesIn(pieces.slice(from + 1)) : undefined;
    if (!choices || choices.all.length < 2) continue;
    const before = pieces.slice(0, from).join('');
    const after = pieces.slice(from + 1 + choices.length).join('');
    // The first one goes first, so what is inside of a choice belongs to that one only.
    return choices.all.flatMap((choice) => spread(before + choice + after));
  }
  return [word];
}

/** Up to the "}" that ends it, and how many pieces that is. Undefined when nothing ends it. */
function choicesIn(pieces: string[]): { all: string[]; length: number } | undefined {
  const all = [''];
  let depth = 0;
  for (const [at, piece] of pieces.entries()) {
    if (piece === '}' && depth-- === 0) return { all, length: at + 1 };
    if (piece === '{') depth++;
    if (piece === ',' && depth === 0) all.push('');
    else all.push(`${all.pop()}${piece}`);
  }
  return undefined;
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
/** Nobody knows yet what a new tab will be called, and a guess could be someone else's. */
const NEW = 'new';
/** These leave a tab, when they are not about one that is there. */
const OPENS = ['open', 'do', 'sign-in', 'sign-up'];
const isAboutNew = ([first = '', second]: string[]) =>
  second === NEW && first in operations && 'tab' in operations[first as OperationName].input.shape;

interface Line {
  words: string[];
  at: number;
}

/** Lines that have to wait for each other: those about one tab, also when that opens only now. */
function jobsOf(lines: Line[]): Line[][] {
  let opens: number | undefined;
  const jobs = Map.groupBy(lines, ({ words, at }) => {
    if (opens !== undefined && isAboutNew(words)) return opens;
    const tab = words.find((word) => TAB.test(word));
    if (!tab && OPENS.includes(words[0] ?? '')) opens = at;
    return tab ?? at;
  });
  return [...jobs.values()];
}
const shown = (words: string[]) => words.map(typed).join(' ');
/** Enough of a line to know it by. */
const LONGEST_LINE = 80;
const startOf = (line: string) =>
  line.length > LONGEST_LINE ? `${line.slice(0, LONGEST_LINE - 1)}…` : line;

/** Which site a line is about, as far as its words say. */
function siteOf([first]: Line[]): string {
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
  // Some say little. The others can have what those leave over.
  const most = Math.max(LEAST_LETTERS, Math.floor((2 * MOST_LETTERS) / lines.length));
  const answers: Said[] = [];
  await sideBySide(jobsOf(lines), siteOf, async (job) => {
    let isStuck = false;
    let opened: string | undefined;
    for (const [nth, { words, at }] of job.entries()) {
      const isNew = nth > 0 && isAboutNew(words);
      const exact = isNew && opened ? words.with(1, opened) : words;
      const answer: Said =
        isStuck && (isAct(words) || (isNew && !opened))
          ? { err: 'Not done, because a line before it did not work in this tab.', code: 1 }
          : ((await one(exact, most)) ?? { err: 'This one only works by itself.', code: 2 });
      answers[at] = answer;
      isStuck ||= answer.code > 0;
      if (nth === 0) opened = /^(t\d+) {2}/m.exec(answer.out ?? answer.err ?? '')?.[1];
    }
  });
  const said = lines.map(({ at }) =>
    [answers[at]?.out, answers[at]?.err].filter((part) => part !== undefined).join('\n'),
  );
  onceEach(said);
  const fair = shareOf(said, MOST_LETTERS);
  const parts = lines.map(
    ({ words }, nth) => `=== ${shown(words)}\n${upTo(said[nth] ?? '', fair)}`,
  );
  const failed = lines.flatMap(({ words, at }, nth) =>
    answers[at]?.code ? [`${nth + 1}. ${startOf(shown(words))}`] : [],
  );
  parts.push(
    failed.length > 0
      ? `=== ${failed.length} of ${lines.length} not done, or not completely:\n${failed.join('\n')}`
      : `=== ${lines.length} of ${lines.length} done`,
  );
  // Programs that agents run in show much less of a command that ends with 1. Most of the answers
  // would be lost, and all of them are asked again.
  return { out: parts.join('\n\n'), code: failed.length < lines.length ? 0 : 1 };
}

/** What holds for a whole site comes with each page of it. Once is enough. */
const FOR_A_SITE = /^! (?:Shortcuts here|To make an account here): .*\n?/gm;
function onceEach(texts: string[]): void {
  const known = new Set<string>();
  for (const [at, text] of texts.entries()) {
    texts[at] = text.replaceAll(FOR_A_SITE, (line) => {
      const key = line.trim().replaceAll(/\bt\d+\b/g, 'tab');
      const isNew = !known.has(key);
      known.add(key);
      return isNew ? line : '';
    });
  }
}

/** How much each may say, so that all together fit. Short ones leave room for the others. */
function shareOf(texts: string[], most: number): number {
  const sizes = texts.map((text) => text.length).toSorted((a, b) => a - b);
  let left = most;
  for (const [at, size] of sizes.entries()) {
    const share = Math.floor(left / (sizes.length - at));
    if (size > share) return share;
    left -= size;
  }
  return Number.POSITIVE_INFINITY;
}

function upTo(text: string, most: number): string {
  if (text.length <= most) return text;
  const start = text.slice(0, Math.max(1, text.lastIndexOf('\n', most)));
  return `${start}\n--- ${text.length - start.length} more letters, which did not fit with the others ---`;
}
