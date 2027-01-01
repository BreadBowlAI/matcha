import {
  type Asking,
  isAsking,
  isLent,
  restOf,
  type Sending,
  type Shortcut,
  type WayFound,
  withAlong,
  writeAsking,
} from '@matcha/manifest';
import { type InputOf, MatchaError, type OutputOf } from '@matcha/protocol';
import { askAtCheck, BOT_CHECK, saysBotCheck } from './bots.ts';
import { namesIn } from './hide.ts';
import { isTab } from './names.ts';
import type { Runner, WorkedOut } from './ports.ts';
import { addressOf, helpOf, type Row, readBlanks, runShortcut } from './shortcuts.ts';

type Values = Record<string, string>;

/** Where shortcuts are kept. */
export interface Shelf {
  /** The site that a shortcut for this page is for, when it asks at these addresses. */
  siteFor(url: string, asks: string[]): Promise<string>;
  called(site: string, name: string): Promise<Shortcut | undefined>;
  keep(site: string, shortcut: Shortcut): Promise<void>;
}

/** The first ones. If none of them gives what the page shows, the others will not either. */
const MOST_TRIES = 3;
const MOST_LISTED = 5;
/** So much of a row has to be the same. What counts something can be higher by now. */
const SAME = 0.5;

/**
 * "matcha keep": makes a shortcut of what someone just did in a tab. It works out the question behind it,
 * asks that once more without the page, and only keeps it when the same comes back.
 */
export async function keepShortcut(
  runner: Runner,
  shelf: Shelf,
  input: Omit<InputOf<'keep'>, 'env' | 'why'>,
): Promise<OutputOf<'keep'>> {
  const { tab, name, blanks, want, about, request, replace, new: isNew } = input;
  if (!isTab(tab)) {
    const problem = `${tab} is not a tab. Do it once in a tab first, and then keep it.`;
    throw new MatchaError('BAD_INPUT', problem, { next: `open ${tab}` });
  }
  checkName(name);
  const values = readBlanks(blanks);
  for (const [blank, value] of Object.entries(values)) checkBlank(blank, value);
  const seen = wantedOf(want, values);
  const url = await addressOf(runner, tab);
  await checkFree(shelf, { url, name, replace });

  const worked = await workedOut(runner, url, { tab, values, want: seen });
  const found = worked.ways.filter((one) => !request || one.requests.includes(request));
  const whole = worked.copied.find(
    (one) => !one.isLeftOut && (!request || one.request === request),
  );
  const isWhole = whole && (!found[0] || isSend(found[0]));
  if (isWhole && !(isNew && whole.way)) throw tooMuch(whole);
  const ways = isWhole && whole.way ? [whole.way, ...found] : found;
  const [first] = ways;
  if (!first) throw nothingFound(tab, values, worked, request);
  if (isSend(first)) {
    if (!request) checkOnly(tab, ways.filter(isSend), worked);
    const { site, shortcut } = await shortcutFrom(shelf, first, { url, name, about });
    await shelf.keep(site, shortcut);
    const left = worked.copied.find((one) => one.request === first.requests.at(-1));
    const more = left && (left.isLeftOut ? leftOut(left) : sameForAll(left));
    const isOfPage = first.steps.some((step) => step.do === 'send' && restOf(step));
    const ofPage = isOfPage ? [aboutForm(worked, first.requests.at(-1) ?? '')] : [];
    const notices = [...worked.notices, ...(more ? [more] : []), ...ofPage];
    return { ...kept(site, shortcut, { ...worked, notices }), tried: false, others: [] };
  }

  const how = { tab, url, name, about, values };
  const { site, shortcut, ms, data, others } = await readingOf(runner, shelf, ways, how);
  await shelf.keep(site, shortcut);
  const also = worked.another && (await runWith(runner, { ...shortcut, site }, worked.another));
  return {
    ...{ ...kept(site, shortcut, worked), tried: true, ms, ...(data && { data }), others },
    ...(also && { also: { blanks: worked.another ?? {}, ...also } }),
  };
}

function aboutForm({ kept = {}, lists = {}, filled = {} }: WorkedOut, request: string): string {
  const all = Object.keys(lists[request] ?? {}).join(' and ');
  const byCode = filled[request]?.join(' and ');
  return [
    'All else in that form stays as its page has it.',
    // Only a list that the site made itself does not say what it has set.
    Object.keys(kept[request] ?? {}).length > 0 &&
      'Was something like that already when you set it? Then the shortcut does not set it: keep it from one where it was not.',
    byCode &&
      `Code of that page fills in ${byCode}, and the shortcut always sends what that was now. So it is only for those that have the same there.`,
    all &&
      `It sets all of ${all}, so it is only for those that had the same there before. For others, use "do" with --each.`,
  ]
    .filter(Boolean)
    .join(' ');
}

const isSend = (way: WayFound) => way.steps.at(-1)?.do === 'send';

interface Reading {
  site: string;
  shortcut: Shortcut;
  ms: number;
  data?: OutputOf<'run'>['data'];
  /** What else the site says. */
  others: string[];
}

/** The first of these ways that says the same as the page, when it is asked without the page. */
async function readingOf(
  runner: Runner,
  shelf: Pick<Shelf, 'siteFor'>,
  ways: WayFound[],
  how: { tab: string; url: string; name: string; about: string | undefined; values: Values },
): Promise<Reading> {
  const problems: string[] = [];
  for (const way of ways.filter((one) => !isSend(one)).slice(0, MOST_TRIES)) {
    const { site, shortcut } = await shortcutFrom(shelf, way, how);
    const tried = await tryLess(runner, { ...shortcut, site }, how.values, way);
    if (!('problem' in tried)) {
      const { steps, ms, data } = tried;
      return {
        site,
        shortcut: { ...shortcut, steps },
        ms,
        ...(data && { data }),
        others: way.others,
      };
    }
    problems.push(`${way.requests.join(' and ')}: ${tried.problem}`);
  }
  throw new MatchaError(
    'NOT_DONE',
    `Matcha found how the page gets it, but without the page it is not the same, so nothing was kept. ${problems.join(' ')}`,
    { next: `network ${how.tab} ${ways[0]?.requests.at(-1)}` },
  );
}

interface Learned extends Reading {
  url: string;
  fields: string[];
  /** Those that this page does not say, although someone wants to know them. */
  unsaid: string[];
}

/** What the page in a tab says of this, as a way to ask the same about another one. Nothing is kept. */
export async function learnReading(
  runner: Runner,
  shelf: Pick<Shelf, 'siteFor'>,
  { tab, values, want }: { tab: string; values: Values; want: Values },
): Promise<Learned> {
  const url = await addressOf(runner, tab);
  const worked = await workedOut(runner, url, { tab, values, want });
  const ways = worked.ways.filter((one) => !isSend(one));
  if (ways.length === 0) throw nothingFound(tab, values, worked);
  const how = { tab, url, name: 'do', about: undefined, values };
  const reading = await readingOf(runner, shelf, ways, how);
  return { ...reading, url, fields: Object.keys(want), unsaid: worked.unsaid ?? [] };
}

/**
 * Has the page in this tab asked for these in the same way, and does it say them? Then it is the right way for more
 * than one. A number of one thing can be the number of another one inside of the site, by chance. And what was read
 * can be something beside it, that says the same on the first page.
 */
export async function isAskedSo(
  runner: Runner,
  shelf: Pick<Shelf, 'siteFor'>,
  { shortcut, unsaid }: Pick<Learned, 'shortcut' | 'unsaid'>,
  { tab, values, want }: { tab: string; values: Values; want: Values },
): Promise<boolean> {
  const { url, ways, unsaid: now = [] } = await runner.workOut(tab, values, want, true);
  if (now.some((name) => !unsaid.includes(name))) return false;
  const codesOf = ({ steps }: Shortcut) =>
    steps
      .filter(isAsking)
      .map(({ method, address, body }) => JSON.stringify([method, address, body]));
  const known = new Set(codesOf(shortcut));
  const how = { url, name: shortcut.name, about: undefined };
  const all = await Promise.all(ways.map((way) => shortcutFrom(shelf, way, how)));
  return all.some((one) => codesOf(one.shortcut).every((code) => known.has(code)));
}

async function workedOut(
  runner: Runner,
  url: string,
  { tab, values, want }: { tab: string; values: Values; want: Values },
): Promise<WorkedOut> {
  const worked = await runner.workOut(tab, values, want);
  if (!saysBotCheck(worked.notices)) return worked;
  throw new MatchaError('NOT_ALLOWED', BOT_CHECK, { next: askAtCheck(url, tab) });
}

const kept = (site: string, shortcut: Shortcut, { notices }: WorkedOut) => ({
  ...{ site, shortcut: helpOf(shortcut), notices },
  steps: shortcut.steps.map((step) => (isAsking(step) ? writeAsking(step) : step.do)),
});

const NAME = /^[a-z]\w*$/i;
function checkName(name: string): void {
  if (/^[a-z][\w-]*$/i.test(name)) return;
  const problem = `"${name}" can't be the name of a shortcut. Take one word, like find.`;
  throw new MatchaError('BAD_INPUT', problem);
}

function checkBlank(blank: string, value: string): void {
  if (!NAME.test(blank)) {
    throw new MatchaError('BAD_INPUT', `"${blank}" can't be the name of a blank. Take one word.`);
  }
  if (namesIn(value).length > 0) {
    throw new MatchaError('BAD_INPUT', `A shortcut like this can't have a secret in ${blank}.`);
  }
  if (value.trim() === '') {
    throw new MatchaError(
      'BAD_INPUT',
      `Say what ${blank} was, like ${blank}="tea". Matcha looks for that in what the page asked.`,
    );
  }
}

/** What someone wants to know, as the page has it now. */
export function wantedOf(words: string[], values: Values): Values {
  const wanted = readBlanks(words);
  for (const [field, value] of Object.entries(wanted)) checkWanted(field, value, values);
  return wanted;
}

function checkWanted(field: string, value: string, values: Record<string, string>): void {
  const problem = !NAME.test(field)
    ? `"${field}" can't be the name of something to know. Take one word.`
    : Object.hasOwn(values, field)
      ? `${field} is what you typed. Give what you want to know another name.`
      : /\[(?:hidden|secret)\b/.test(value)
        ? `${field} is hidden, so nothing can look for it.`
        : value.trim() === '' && `Say what the page has for ${field} now, like ${field}="12.99".`;
  if (problem) throw new MatchaError('BAD_INPUT', problem);
}

async function checkFree(
  shelf: Shelf,
  { url, name, replace }: { url: string; name: string; replace: boolean },
): Promise<void> {
  const site = await shelf.siteFor(url, []);
  if (replace || !(await shelf.called(site, name))) return;
  throw new MatchaError(
    'BAD_INPUT',
    `${site} has a shortcut called ${name} already. Take another name, or put this one in its place with --replace.`,
    { next: `manifest ${site}` },
  );
}

/** What is asked at the site itself is short in there, and all else is written in full. */
export async function shortcutFrom(
  shelf: Pick<Shelf, 'siteFor'>,
  { steps }: WayFound,
  { url, name, about }: { url: string; name: string; about: string | undefined },
): Promise<{ site: string; shortcut: Shortcut }> {
  const { origin, host } = new URL(url);
  const whole = (address: string) => (address.startsWith('/') ? origin + address : address);
  const isLending = (step: Asking | Sending) =>
    JSON.stringify(step.headers).includes('"page"') || JSON.stringify(step).includes('{"page":');
  // One that a page lends something for can be anywhere.
  const asks = steps.filter((step) => !isLending(step)).map(({ address }) => whole(address));
  const site = await shelf.siteFor(url, asks);
  const inFull = (address: string) => (host === site ? address : whole(address));
  const written = steps.map((step) => ({
    ...withAlong(step, (one) => (isLent(one) && 'page' in one ? { page: inFull(one.page) } : one)),
    address: inFull(step.address),
  }));
  return { site, shortcut: { name, ...(about && { about }), steps: written } };
}

/** Like the number of a visit, or of the version that is on the site today. */
const isMadeUp = (value: unknown) =>
  typeof value === 'string' && /[\da-f]{8}-[\da-f]{4}-|[\da-f]{20,}/i.test(value);

/**
 * Pages send a lot along that the site never asked for, and some of it is only good for a day. So the first
 * try is without all that, and the next one without what is made up. Only when the answer is another one,
 * it stays.
 */
async function tryLess(
  runner: Runner,
  shortcut: Shortcut & { site: string },
  values: Record<string, string>,
  way: WayFound,
) {
  const { steps } = shortcut;
  const withThose = (isLeft: (value: unknown) => boolean) =>
    steps.map((step) => {
      if (step.do !== 'get') return step;
      const left = Object.entries(step.headers).filter(([, value]) => isLeft(value));
      return { ...step, headers: Object.fromEntries(left) };
    });
  const all = [withThose(() => false), withThose((value) => !isMadeUp(value)), steps];
  const ways = [...new Map(all.map((one) => [JSON.stringify(one), one])).values()];
  const tryWith = async (those: Shortcut['steps']) => {
    const began = Date.now();
    const tried = await tryOut(runner, { ...shortcut, steps: those }, values, way);
    return { ...tried, steps: those, ms: Date.now() - began };
  };
  let tried = await tryWith(ways[0] ?? steps);
  for (const those of ways.slice(1)) if ('problem' in tried) tried = await tryWith(those);
  return tried;
}

type Ran = Partial<Pick<OutputOf<'run'>, 'data' | 'notices'>> | { problem: string };

/** Runs it by itself, without the page. */
async function runWith(
  runner: Runner,
  shortcut: Shortcut & { site: string },
  values: Record<string, string>,
): Promise<Ran> {
  try {
    const { data, problems, notices } = await runShortcut(runner, async () => [shortcut], {
      ...{ tab: shortcut.site, name: shortcut.name, seconds: 10 },
      blanks: Object.entries(values).map(([name, value]) => `${name}=${value}`),
    });
    const [problem] = problems;
    return problem
      ? { problem: problem.problem }
      : { data, ...(notices.length > 0 && { notices }) };
  } catch (error) {
    if (error instanceof MatchaError) return { problem: error.message };
    throw error;
  }
}

/** Asks it all again, without the page. It has to say what the page said. */
async function tryOut(
  runner: Runner,
  shortcut: Shortcut & { site: string },
  values: Record<string, string>,
  { sample }: WayFound,
): Promise<Ran> {
  const ran = await runWith(runner, shortcut, values);
  if ('problem' in ran) return ran;
  // It can take more than one question, and then each says a part of it.
  const all = ran.data ?? [];
  const now = {
    values: Object.assign({}, ...all.map(({ values }) => values)) as Row,
    rows: all.flatMap(({ rows = [], lists = {} }) => [
      ...rows,
      ...Object.values(lists).flatMap((list) => list.rows),
    ]),
  };
  const isThere =
    sample.rows.length > 0
      ? sample.rows.some((row) => now.rows.some((one) => isAlike(row, one)))
      : isAlike(sample.values, now.values);
  return isThere ? { data: ran.data } : { problem: 'It says something else than the page.' };
}

function isAlike(one: Row, other: Row): boolean {
  const names = Object.keys(one).filter((name) => one[name] !== null);
  const same = names.filter((name) => one[name] === other[name]);
  return same.length > 0 && same.length >= names.length * SAME;
}

/** Of two things that were sent, nobody can say which one was meant. */
function checkOnly(tab: string, sends: WayFound[], { silent }: WorkedOut): void {
  if (silent.length > 0) {
    throw new MatchaError(
      'NOT_DONE',
      `${cantTell(silent)} It was sent somewhere too, but that does not say what the page shows. So nothing was kept. Was it to change something there? Say which one it is: --request ${sends[0]?.requests.at(-1)}`,
      { next: `network ${tab} ${silent.at(-1)}` },
    );
  }
  if (sends.length < 2) return;
  const list = sends
    .slice(0, MOST_LISTED)
    .map(({ requests, steps }) => {
      const last = steps.at(-1);
      return `\n  ${requests.at(-1)}  ${last && 'method' in last ? last.method : ''} ${last?.address.replace(/\?.*/s, '')}`;
    })
    .join('');
  throw new MatchaError(
    'NOT_DONE',
    `The page sent this in ${sends.length} ways, and it could be any of them. Say which one, with --request:${list}`,
    { next: `network ${tab} ${sends[0]?.requests.at(-1)}` },
  );
}

type Copied = WorkedOut['copied'][number];
const MOST_NAMES = 4;
/** A site chose these names, so only what can be nothing but a name is said. */
function saidOf({ names }: Copied): string {
  const plain = names.filter((name) => /^[\w.[\]-]{1,30}$/.test(name)).slice(0, MOST_NAMES);
  const more = names.length - plain.length;
  return [...plain, ...(more > 0 ? [`${more} more`] : [])]
    .join(', ')
    .replace(/, (?=[^,]*$)/, ' and ');
}

const leftOut = (one: Copied) =>
  `The page also sent ${saidOf(one)}, the way this one has it. That is left out, so the others keep what they have there.`;

const sameForAll = (one: Copied) => `Each new one gets the same ${saidOf(one)} as this one.`;

/** The same for others would write what this one has over what they have. */
const tooMuch = (one: Copied) =>
  new MatchaError(
    'NOT_DONE',
    `${one.request} also sends ${saidOf(one)}, the way this one has it. For others that would write it over what they have there, so nothing was kept. Did it make something new, and change nothing that was there? Then say so, with --new. If not, take the steps on the page of each: write them as a shortcut with go, fill and click.`,
    { next: 'docs shortcuts' },
  );

const cantTell = (silent: string[]) =>
  `The site was asked for it with ${silent.at(-1)}, but Matcha can't tell what in the answer is about that, and what is on every page there.`;

function nothingFound(
  tab: string,
  values: Record<string, string>,
  { unclear, silent, refused, ways, near }: WorkedOut,
  request?: string,
): MatchaError {
  const all = Object.values(values).map((value) => JSON.stringify(value));
  const said = all.join(' and ');
  const [last] = refused.toReversed();
  if (request && ways.length > 0) {
    const others = ways.slice(0, MOST_LISTED).flatMap(({ requests }) => requests.at(-1) ?? []);
    const problem = `${request} is not one that goes from ${said || 'nothing'} to what the page shows. These are: ${others.join(', ')}.`;
    return new MatchaError('NOT_FOUND', problem, { next: `network ${tab} ${request}` });
  }
  if (unclear.length > 0) return new MatchaError('NOT_DONE', unclear.slice(0, 3).join(' '));
  if (silent.length > 0) {
    return new MatchaError(
      'NOT_FOUND',
      `${cantTell(silent)} So nothing was kept. To write the steps yourself, look for something that you want to know, in the words of the page.`,
      { next: `network ${tab} --find <text>` },
    );
  }
  if (last) {
    const problem = `${last.request} has ${said || 'what the page shows'} in it, but that can't be a shortcut. ${last.why}`;
    return new MatchaError('NOT_DONE', problem, { next: `network ${tab} ${last.request}` });
  }
  if (near) {
    const [has, lacks] = [near.has, near.lacks].map((names) =>
      names.map((name) => JSON.stringify(values[name])).join(' and '),
    );
    const sent = near.sent.filter((one) => /^[\w.[\]-]{1,30}=[\w.:-]{1,30}$/.test(one));
    const also =
      sent.length > 0 ? ` It sent this too: ${sent.slice(0, MOST_LISTED).join(', ')}.` : '';
    const problem = `${near.request} has ${has} in it, but not ${lacks}.${also} Sites often have a number or a word of their own for what a page shows. Is it one of those? Then give that for ${near.lacks.join(' and ')}.`;
    return new MatchaError('NOT_FOUND', problem, { next: `network ${tab} ${near.request}` });
  }
  const what = said
    ? `Nothing that this tab asked or sent has ${said} in it. Say it the way the page had it, or search there first. Some pages also look through what they have already, and ask nobody. Then write down the steps that you took: matcha docs shortcuts`
    : 'The page shows nothing of the data that it asked for.';
  return new MatchaError('NOT_FOUND', what, { next: `network ${tab}` });
}
