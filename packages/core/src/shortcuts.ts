import { valuesIn } from '@matcha/blanks';
import {
  blanksIn,
  blanksOf,
  blanksOfText,
  type Doing,
  filled,
  isAsking,
  isItsOwn,
  isLent,
  isLentThere,
  isNumber,
  numbersIn,
  pagesIn,
  type Shortcut,
  usageOf,
  wantedIn,
  withAlong,
} from '@matcha/manifest';
import {
  finishAddress,
  type InputOf,
  inQuotes,
  MatchaError,
  type OutputOf,
} from '@matcha/protocol';
import { forEach, readTable, rowsToDo } from './each.ts';
import { namesIn } from './hide.ts';
import { checkNamed, isTab, noTab } from './names.ts';
import { NO_CHANGE } from './outline.ts';
import type { Runner } from './ports.ts';
import { checkPlace, Stuck, type Taking, take } from './steps.ts';

/** A shortcut, and the site that it is for. */
export type ShortcutOf = Shortcut & { site: string };

/** "matcha run": does the steps that someone wrote down before, with new values in the blanks. */
export async function runShortcut(
  runner: Runner,
  known: (address: string) => Promise<ShortcutOf[]>,
  { tab: where, name, blanks, each, rows: only, ...how }: Omit<InputOf<'run'>, 'env' | 'why'>,
): Promise<OutputOf<'run'>> {
  checkPlace(where);
  const url = isTab(where) ? await addressOf(runner, where) : finishAddress(where);
  const all = await known(url);
  if (all.length === 0) {
    throw new MatchaError('NOT_FOUND', `Nobody has written a shortcut for ${where} yet.`, {
      next: 'docs keep',
    });
  }
  if (name === undefined) return { ...nothingDone(where, url), shortcuts: all.map(helpOf) };
  const shortcut = pick(all, name, where);
  const there = { shortcut, where, url };
  const table = rowsIn(
    { name: shortcut.name, blanks: blanksOf(shortcut), words: blanks },
    each,
    only,
  );
  if (!table)
    return runOne(runner, { ...there, values: valuesFor(there, readBlanks(blanks)), how });
  // All of them are looked at before the first one is done.
  const values = new Map(
    table.rows.map((row, at) => [
      row,
      inRow(table.numbers[at], () => valuesFor(there, { ...table.given, ...row })),
    ]),
  );
  const usesPage = shortcut.steps.some((step) => !isAsking(step));
  const done = await forEach({
    ...{
      rows: table.rows,
      numbers: table.numbers,
      unused: table.unused,
      names: asksFor(shortcut.steps),
      url,
      max: how.max,
    },
    isOnlyDone: asksFor(shortcut.steps).length === 0,
    // One tab can only do one thing after the other.
    atOnce: () => (!usesPage ? QUESTIONS : isTab(where) ? 1 : PAGES),
    run: async (row, hears, leads) => {
      const its = { ...how, max: ALL, isRow: true, hears, leads };
      const mine = { values: values.get(row) ?? {}, how: its };
      const ran = await runOne(runner, { ...there, ...mine });
      // Nobody goes on from a hundred tabs. Only where the first one got stuck, someone wants to look.
      const isWanted = isTab(where) || (row === table.rows[0] && ran.problems.length > 0);
      if (ran.tab && !isWanted) await runner.close(ran.tab).catch(() => {});
      return ran;
    },
  });
  const notices = [...done.notices];
  // A page can also say that it did not work, and nobody has seen that.
  if (!sees(shortcut.steps.at(-1))) notices.push(NOBODY_LOOKED);
  if (usesPage && done.each && table.rows.length >= MANY_PAGES) notices.push(A_PAGE_EACH);
  return { ...done, notices };
}

const sees = (last?: Doing) => last !== undefined && (last.do === 'see' || isAsking(last));
/** From so many on, a quicker way is worth the few commands that it takes. */
export const MANY_PAGES = 3;
const A_PAGE_EACH =
  'This opened a page for every row. Most sites can do without, and then it takes a small part of the time: give the table to "do", with the same steps. More: matcha docs many';
const NOBODY_LOOKED =
  'No step looks at what came of it. So "done" only means that all of it was filled in and pressed. End the shortcut with what the page says when it worked, like see(\'Saved\').';

/** The names of what the steps read. */
export const asksFor = (steps: Doing[]): string[] =>
  steps.flatMap((step) => {
    if (step.do === 'maybe') return asksFor(step.steps);
    return 'fields' in step ? Object.keys(step.fields) : [];
  });

function inRow<T>(number: number | undefined, work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof MatchaError)) throw error;
    const { code, message, next } = error;
    throw new MatchaError(code, `Row ${number}: ${message}`, { next });
  }
}

/** As many as a browser asks one site at the same time. */
export const QUESTIONS = 6;
/** As many as a person might open in tabs. */
export const PAGES = 4;
/** Letters of one row among many. What is too much is only known with all of them. */
export const ALL = 2_000_000;

interface One {
  shortcut: ShortcutOf;
  where: string;
  url: string;
  values: Record<string, string>;
  how: Partial<
    Pick<
      Parameters<typeof take>[1],
      | 'seconds'
      | 'max'
      | 'isRow'
      | 'hears'
      | 'gives'
      | 'leads'
      | 'lands'
      | 'known'
      | 'trail'
      | 'only'
    >
  >;
}

export function runOne(runner: Runner, { shortcut, where, url, values, how }: One) {
  const { site, steps } = shortcut;
  const whole = (address: string) => wholeAddress(address, site, url);
  const puts = putsIn({ site, values, whole });
  return take(runner, { tab: where, steps, site, ...puts, isTidy: true, ...how });
}

/** Puts in the blanks what was given, and what the steps before have read, and makes addresses whole. */
export function putsIn({
  site,
  values,
  whole,
  goesAnywhere = false,
  sites,
}: {
  site: string;
  values: Record<string, string>;
  whole: (address: string) => string;
  /** A go step is as in a browser: to any page, and from the one that it is on. */
  goesAnywhere?: boolean;
  /** A page can lend something for another host. Then that has to be one of these, if there are any. */
  sites?: string[];
}): Required<Pick<Taking<Doing>, 'fill' | 'ready'>> {
  const isFree = (step: Doing) => !('address' in step) || (goesAnywhere && step.do === 'go');
  const fill = (step: Doing, read: Row): Doing => {
    const known = Object.entries(read).filter((one): one is [string, string] => one[1] !== null);
    const next = filled(step, { ...values, ...Object.fromEntries(known) });
    if (!('address' in next) || isFree(next)) return next;
    const there = { ...next, address: whole(next.address) };
    if (!isAsking(there)) return there;
    // The pages that something is lent from are on this site too.
    return withAlong(there, (one) =>
      isLent(one) && 'page' in one ? { page: whole(one.page) } : one,
    );
  };
  const ready = (step: Doing, read: Row): Doing => {
    for (const name of blanksIn(step)) {
      if (Object.hasOwn(read, name)) checkRead(step, name, read[name]);
    }
    const next = fill(step, read);
    if (!('address' in next) || isFree(next)) return next;
    // What another site lends would open the door to that one, with whoever is signed in there.
    const lender = isAsking(next) && pagesIn(next).find((page) => !isItsOwn(site, page));
    if (lender) throw new Stuck(`${lender} is no page of ${site}, so it can't lend anything.`);
    if (isItsOwn(site, next.address)) return next;
    if (isLentThere(step) && (!sites || sites.some((one) => isItsOwn(one, next.address)))) {
      return next;
    }
    const more =
      sites && isLentThere(step) ? ' Is it meant to go there? Then name it at the top too.' : '';
    throw new Stuck(`That would go to ${next.address}, and this is only for ${site}.${more}`);
  };
  return { fill, ready };
}

interface Rows {
  rows: Record<string, string>[];
  /** Which row of the table each one is. */
  numbers: number[];
  /** The same for all of them. */
  given: Record<string, string>;
  /** What else the table says about each of them, and the shortcut has no blank for. */
  unused: Record<string, string>[];
}

interface ForRows {
  name: string;
  blanks: string[];
  /** It takes whatever it gets, so all that the table has is for it. */
  takesAll?: boolean;
  words: string[];
}

/** From a table, or from a blank that has several values: number=1 number=2. Undefined when it is only one. */
export function rowsIn(
  { name: called, blanks, takesAll = false, words }: ForRows,
  table?: string,
  only?: string,
): Rows | undefined {
  const all = Map.groupBy(words, (word) => word.slice(0, Math.max(0, word.indexOf('='))).trim());
  const [several, ...others] = [...all].filter(([, some]) => some.length > 1);
  if (table === undefined) {
    if (only !== undefined) {
      throw new MatchaError('BAD_INPUT', '--rows needs a table. Give it with --each rows.csv');
    }
    if (!several) return undefined;
    const [name, some] = several;
    if (others.length > 0) {
      const names = `${name} and ${others.map(([other]) => other).join(' and ')}`;
      throw new MatchaError(
        'BAD_INPUT',
        `${names} have several values each, and nobody can tell which belong together. Give a table: --each rows.csv`,
      );
    }
    const given = readBlanks(words.filter((word) => !some.includes(word)));
    const rows = some.map((word) => readBlanks([word]));
    return { given, rows, numbers: rows.map((_, at) => at + 1), unused: [] };
  }
  if (several) {
    throw new MatchaError(
      'BAD_INPUT',
      `${several[0]} is there more than once. Put it in the table.`,
    );
  }
  const blankFor = (name: string) =>
    blanks.find((one) => one === name) ??
    blanks.find((one) => one.toLowerCase() === name.toLowerCase()) ??
    (takesAll ? name : undefined);
  const read = readTable(table);
  const names = Object.keys(read[0] ?? {});
  const unused = names.filter((name) => !blankFor(name));
  if (unused.length === names.length) {
    const needs = blanks.length > 0 ? `needs ${blanks.join(' and ')}` : 'has no blanks';
    throw new MatchaError(
      'BAD_INPUT',
      `${called} ${needs}, and the table only has ${names.join(', ')}.`,
    );
  }
  const numbers = rowsToDo(only, read.length);
  const rows = numbers.map((number) =>
    Object.fromEntries(
      Object.entries(read[number - 1] ?? {}).flatMap(([name, value]) => {
        const blank = blankFor(name);
        return blank ? [[blank, value]] : [];
      }),
    ),
  );
  checkNamed(...rows.flatMap((row) => Object.values(row)));
  const more = numbers.map((number) =>
    Object.fromEntries(unused.map((name) => [name, read[number - 1]?.[name] ?? ''])),
  );
  return { given: readBlanks(words), rows, numbers, unused: more };
}

export type Row = Record<string, string | null>;

/** Can what a step read go in a blank of the next one? */
function checkRead(step: Doing, name: string, value?: string | null): void {
  if (!value) throw new Stuck(`There is no ${name}, and the next step needs one.`);
  if (/\[(?:hidden|secret)\b/.test(value)) {
    throw new Stuck(`${name} is hidden, so the next step can't use it.`);
  }
  if (inAddress(step).includes(name) && /^\.+$/.test(value)) {
    throw new Stuck(`${name} is only "${value}", and that leads nowhere.`);
  }
  if (inNumbers(step).includes(name) && !isNumber(value)) {
    throw new Stuck(`${name} is ${JSON.stringify(value)}, and the next step needs a number.`);
  }
}

const inAddress = (step: Doing) => ('address' in step ? blanksOfText(step.address) : []);
const inLists = (step: Doing) =>
  isAsking(step) ? wantedIn(step.fields).flatMap(blanksOfText) : [];
const inNumbers = (step: Doing) => (isAsking(step) ? numbersIn(step).flatMap(blanksOfText) : []);

export async function addressOf(runner: Runner, tab: string): Promise<string> {
  const info = (await runner.tabs()).find((one) => one.tab === tab);
  if (!info) throw noTab(tab);
  return info.url;
}

export const helpOf = (one: Shortcut) => ({
  usage: usageOf(one),
  ...(one.about !== undefined && { about: one.about }),
});

const nothingDone = (where: string, url: string) => ({
  ...{ tab: isTab(where) ? where : '', url, title: '', hidden: [], notices: [] },
  ...{ did: [], seen: [], problems: [], not_done: [], ...NO_CHANGE, left_out: 0 },
});

function pick(all: ShortcutOf[], name: string, where: string): ShortcutOf {
  const found = all.find((one) => one.name === name);
  if (found) return found;
  const list = all.map((one) => `\n  matcha run ${where} ${usageOf(one)}`).join('');
  throw new MatchaError('NOT_FOUND', `There is no shortcut "${name}" here:${list}`);
}

export function readBlanks(words: string[]): Record<string, string> {
  const given = words.map((word): [string, string] => {
    const at = word.indexOf('=');
    if (at > 0) return [word.slice(0, at).trim(), word.slice(at + 1)];
    throw new MatchaError('BAD_INPUT', `Say what "${word}" is for, like text=${inQuotes(word)}.`);
  });
  checkNamed(...given.map(([, value]) => value));
  return Object.fromEntries(given);
}

/** A secret can only go in a field, and only by itself. So the blank has to be all that is put there. */
function checkSecrets({ name, steps }: Checked, given: Record<string, string>): void {
  for (const [blank, value] of Object.entries(given)) {
    const [secret] = namesIn(value);
    if (!secret) continue;
    const uses = steps
      .flatMap((step) => (step.do === 'maybe' ? step.steps : [step]))
      .filter((step) => blanksIn(step).includes(blank));
    const isAlone = (step: Doing) =>
      step.do === 'set' && step.value === `{${blank}}` && !blanksIn({ ...step, value: '' }).length;
    if (value === `[secret: ${secret}]` && uses.length > 0 && uses.every(isAlone)) continue;
    throw new MatchaError(
      'BAD_INPUT',
      `A secret can only go in a field, by itself. In ${name}, {${blank}} is for something else.`,
    );
  }
}

interface Given {
  wanted: string[];
  /** Those of steps that were taken before. They can be said again. */
  had?: string[];
  given: Record<string, string>;
  usage: string;
}

/** All blanks have to be filled in before the first step, and nothing else. */
export function checkBlanks(name: string, { wanted, had = [], given, usage }: Given): void {
  const unknown = Object.keys(given).filter((one) => ![...wanted, ...had].includes(one));
  if (unknown.length > 0) {
    throw new MatchaError('BAD_INPUT', `${name} has no ${unknown.join(' or ')}: ${usage}`);
  }
  const missing = wanted.filter((one) => !Object.hasOwn(given, one));
  if (missing.length > 0) {
    throw new MatchaError('BAD_INPUT', `${name} needs ${missing.join(' and ')}: ${usage}`);
  }
}

/** All of its blanks, before anything is done. What the address says already need not be said again. */
function valuesFor(
  { shortcut, where, url }: Pick<One, 'shortcut' | 'where' | 'url'>,
  given: Record<string, string>,
): Record<string, string> {
  const blanks = blanksOf(shortcut);
  const about = shortcut.about ? `\n${shortcut.about}` : '';
  const usage = `matcha run ${where} ${usageOf(shortcut)}${about}`;
  const [first] = shortcut.steps;
  const here = first?.do === 'go' && first.address.startsWith('/') && valuesIn(first.address, url);
  const values = { ...(here || {}), ...given };
  checkBlanks(shortcut.name, { wanted: blanks, given: values, usage });
  checkValues(shortcut, values);
  return values;
}

type Checked = Pick<Shortcut, 'name' | 'steps'>;

/** Can all of it go where the steps put it? */
export function checkValues(steps: Checked, values: Record<string, string>): void {
  checkSecrets(steps, values);
  const all = steps.steps.flatMap((step) => (step.do === 'maybe' ? step.steps : [step]));
  const oddIn = (names: string[], isOdd: (value: string) => boolean) =>
    names.find((name) => Object.hasOwn(values, name) && isOdd(values[name] ?? ''));
  // "." and ".." would lead to another page.
  const odd = oddIn(all.flatMap(inAddress), (value) => /^\.*$/.test(value));
  if (odd) throw new MatchaError('BAD_INPUT', `${odd} can't be "${values[odd]}" in an address.`);
  const empty = oddIn(all.flatMap(inLists), (value) => !value.trim());
  if (empty) {
    throw new MatchaError('BAD_INPUT', `${empty} can't be empty. It says which one is meant.`);
  }
  const word = oddIn(all.flatMap(inNumbers), (value) => !isNumber(value));
  if (word) {
    const problem = `${word} has to be a number, like 12, and not ${JSON.stringify(values[word])}.`;
    throw new MatchaError('BAD_INPUT', problem);
  }
}

/** On the host where the agent is. But a shortcut for a whole site does not start on a part of it. */
export function wholeAddress(address: string, site: string, url: string): string {
  // Some data leads to other hosts like that.
  if (address.startsWith('//')) return `https:${address}`;
  if (!address.startsWith('/')) return address;
  const { origin, host, hostname } = new URL(url);
  const isHere = [host, hostname].some((one) => one === site || one === `www.${site}`);
  return `${isHere ? origin : `https://${site}`}${address}`;
}
