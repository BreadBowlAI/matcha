import { valuesIn } from '@matcha/blanks';
import { blanksOf, type Doing, filled, type Shortcut, usageOf } from '@matcha/manifest';
import { finishAddress, type InputOf, MatchaError, type OutputOf } from '@matcha/protocol';
import { namesIn } from './hide.ts';
import { checkNamed, isTab, noTab } from './names.ts';
import { NO_CHANGE } from './outline.ts';
import type { Runner } from './ports.ts';
import { checkPlace, take } from './steps.ts';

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
  const steps = filled(shortcut, valuesFor(shortcut, readBlanks(blanks), where, url)).map((step) =>
    step.do === 'go' ? { ...step, address: whole(step.address, shortcut.site, url) } : step,
  );
  const { site } = shortcut;
  const [first, ...rest] = steps;
  // No need to see the front page of a site before going to another one there.
  if (!isTab(where) && first?.do === 'go') {
    return take(runner, { tab: first.address, steps: rest, site, ...how });
  }
  return take(runner, { tab: where, steps, site, ...how });
}

async function addressOf(runner: Runner, tab: string): Promise<string> {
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

function readBlanks(words: string[]): Record<string, string> {
  const given = words.map((word): [string, string] => {
    const at = word.indexOf('=');
    if (at > 0) return [word.slice(0, at).trim(), word.slice(at + 1)];
    throw new MatchaError(
      'BAD_INPUT',
      `Say what "${word}" is for, like text=${JSON.stringify(word)}.`,
    );
  });
  const values = given.map(([, value]) => value);
  checkNamed(...values);
  const [secret] = namesIn(values.join('\n'));
  if (secret) {
    throw new MatchaError('BAD_INPUT', '"run" does not put in secrets, but "sign-in" does.', {
      next: `sign-in ${secret}`,
    });
  }
  return Object.fromEntries(given);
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
  const unknown = Object.keys(given).filter((name) => !blanks.includes(name));
  if (unknown.length > 0) {
    throw new MatchaError('BAD_INPUT', `${shortcut.name} has no ${unknown.join(' or ')}: ${usage}`);
  }
  const [first] = shortcut.steps;
  const here = first?.do === 'go' && first.address.startsWith('/') && valuesIn(first.address, url);
  const values = { ...(here || {}), ...given };
  const missing = blanks.filter((name) => !Object.hasOwn(values, name));
  if (missing.length > 0) {
    throw new MatchaError('BAD_INPUT', `${shortcut.name} needs ${missing.join(' and ')}: ${usage}`);
  }
  const inAddress = blanksOf({ ...shortcut, steps: shortcut.steps.filter(isGo) });
  // "." and ".." would lead to another page.
  const odd = inAddress.find((name) => /^\.*$/.test(values[name] ?? ''));
  if (odd) throw new MatchaError('BAD_INPUT', `${odd} can't be "${values[odd]}" in an address.`);
  return values;
}

const isGo = (step: Doing) => step.do === 'go';

/** On the host where the agent is. But a shortcut for a whole site does not start on a part of it. */
function whole(address: string, site: string, url: string): string {
  if (!address.startsWith('/')) return address;
  const { origin, host, hostname } = new URL(url);
  const isHere = [host, hostname].some((one) => one === site || one === `www.${site}`);
  return `${isHere ? origin : `https://${site}`}${address}`;
}
