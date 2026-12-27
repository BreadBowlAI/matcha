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
  type Shortcut,
  usageOf,
  wantedIn,
  withAlong,
} from '@matcha/manifest';
import { finishAddress, type InputOf, MatchaError, type OutputOf } from '@matcha/protocol';
import { namesIn } from './hide.ts';
import { checkNamed, isTab, noTab } from './names.ts';
import { NO_CHANGE } from './outline.ts';
import type { Runner } from './ports.ts';
import { checkPlace, Stuck, take } from './steps.ts';

/** A shortcut, and the site that it is for. */
export type ShortcutOf = Shortcut & { site: string };

/** "matcha run": does the steps that someone wrote down before, with new values in the blanks. */
export async function runShortcut(
  runner: Runner,
  known: (address: string) => Promise<ShortcutOf[]>,
  { tab: where, name, blanks, ...how }: Omit<InputOf<'run'>, 'env' | 'why'>,
): Promise<OutputOf<'run'>> {
  checkPlace(where);
  const url = isTab(where) ? await addressOf(runner, where) : finishAddress(where);
  const all = await known(url);
  if (all.length === 0) {
    throw new MatchaError('NOT_FOUND', `Nobody has written a shortcut for ${where} yet.`, {
      next: 'docs shortcuts',
    });
  }
  if (name === undefined) return { ...nothingDone(where, url), shortcuts: all.map(helpOf) };
  const shortcut = pick(all, name, where);
  const { site, steps } = shortcut;
  const values = valuesFor(shortcut, readBlanks(blanks), where, url);
  const fill = (step: Doing, read: Row): Doing => {
    const known = Object.entries(read).filter((one): one is [string, string] => one[1] !== null);
    const next = filled(step, { ...values, ...Object.fromEntries(known) });
    if (!('address' in next)) return next;
    const whole = (address: string) => wholeAddress(address, site, url);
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
    if (!('address' in next) || isItsOwn(site, next.address) || isLentThere(step)) return next;
    throw new Stuck(`That would go to ${next.address}, and the shortcut is for ${site}.`);
  };
  return take(runner, { tab: where, steps, site, fill, ready, isTidy: true, ...how });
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
    throw new MatchaError(
      'BAD_INPUT',
      `Say what "${word}" is for, like text=${JSON.stringify(word)}.`,
    );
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
  shortcut: ShortcutOf,
  given: Record<string, string>,
  where: string,
  url: string,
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
